import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, desc, eq } from "drizzle-orm";
import type { CreateSubmissionInput, CurrentUser, UpdateSubmissionInput } from "@hackpulse/shared";
import { DB } from "../db/tokens";
import type { Database } from "../db/client";
import { events, submissionRevisions, submissions, teamMembers, teams } from "../db/schema";
import { WebhooksService } from "../webhooks/webhooks.service";

function isOrganizerOrAdmin(user: CurrentUser | null, eventId: string): boolean {
  if (!user) return false;
  if (user.isAdmin) return true;
  return user.eventRoles.some((r) => r.eventId === eventId && r.role === "organizer");
}

@Injectable()
export class SubmissionsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly webhooks: WebhooksService,
  ) {}

  private async findCallerTeam(eventId: string, userId: string) {
    const [row] = await this.db
      .select({ team: teams })
      .from(teamMembers)
      .innerJoin(teams, eq(teams.id, teamMembers.teamId))
      .where(and(eq(teams.eventId, eventId), eq(teamMembers.userId, userId)));

    if (!row) {
      throw new ForbiddenException({
        error: { code: "FORBIDDEN", message: "You must be on a team for this event first" },
      });
    }
    return row.team;
  }

  private async loadWithEvent(submissionId: string) {
    const [row] = await this.db
      .select({ submission: submissions, team: teams, event: events })
      .from(submissions)
      .innerJoin(teams, eq(teams.id, submissions.teamId))
      .innerJoin(events, eq(events.id, teams.eventId))
      .where(eq(submissions.id, submissionId));

    if (!row) {
      throw new NotFoundException();
    }
    return row;
  }

  private async assertCanEdit(submissionId: string, currentUser: CurrentUser) {
    const { submission, team, event } = await this.loadWithEvent(submissionId);

    const [membership] = await this.db
      .select()
      .from(teamMembers)
      .where(and(eq(teamMembers.teamId, team.id), eq(teamMembers.userId, currentUser.id)));

    if (!membership && !isOrganizerOrAdmin(currentUser, event.id)) {
      throw new NotFoundException();
    }

    return { submission, team, event };
  }

  // FR-SUB-01/02
  async create(eventId: string, input: CreateSubmissionInput, userId: string) {
    const team = await this.findCallerTeam(eventId, userId);

    const [submission] = await this.db
      .insert(submissions)
      .values({ ...input, teamId: team.id, status: "draft" })
      .returning();

    return submission;
  }

  async findOne(submissionId: string, currentUser: CurrentUser | null) {
    const { submission, team, event } = await this.loadWithEvent(submissionId);

    const isMember =
      !!currentUser &&
      (await this.db
        .select()
        .from(teamMembers)
        .where(and(eq(teamMembers.teamId, team.id), eq(teamMembers.userId, currentUser.id)))
        .then((rows) => rows.length > 0));
    const isPrivileged = isMember || isOrganizerOrAdmin(currentUser, event.id);

    if (submission.status === "draft" && !isPrivileged) {
      // Draft work in progress is never publicly visible, whatever the
      // event's gallery setting is.
      throw new NotFoundException();
    }

    if (submission.status === "submitted" && !isPrivileged) {
      // FR-GAL-03 applies at the individual-submission level too, not just
      // the gallery listing — an unguessable id shouldn't be treated as a
      // visibility control on its own.
      if (event.galleryVisibility === "hidden") {
        throw new NotFoundException();
      }
      if (event.galleryVisibility === "participants_only" && !currentUser) {
        throw new NotFoundException();
      }
    }

    return submission;
  }

  // FR-SUB-02/03 — rejected server-side once the deadline has passed,
  // regardless of what the client believes the time is.
  async update(submissionId: string, input: UpdateSubmissionInput, currentUser: CurrentUser) {
    const { submission, event } = await this.assertCanEdit(submissionId, currentUser);

    if (submission.status === "submitted") {
      throw new ConflictException({
        error: { code: "CONFLICT", message: "A submitted project can no longer be edited" },
      });
    }

    if (new Date() > event.submissionCloseAt) {
      throw new ConflictException({
        error: { code: "DEADLINE_PASSED", message: "The submission deadline has passed" },
      });
    }

    const [updated] = await this.db.transaction(async (tx) => {
      const rows = await tx
        .update(submissions)
        .set({ ...input, updatedAt: new Date() })
        .where(eq(submissions.id, submissionId))
        .returning();

      await tx.insert(submissionRevisions).values({
        submissionId,
        snapshot: rows[0],
        editedByUserId: currentUser.id,
      });

      return rows;
    });

    return updated;
  }

  // FR-SUB-02 — locks the current draft in for judging.
  async submit(submissionId: string, currentUser: CurrentUser) {
    const { submission, event } = await this.assertCanEdit(submissionId, currentUser);

    if (submission.status === "submitted") {
      throw new ConflictException({
        error: { code: "CONFLICT", message: "Already submitted" },
      });
    }

    if (new Date() > event.submissionCloseAt) {
      throw new ConflictException({
        error: { code: "DEADLINE_PASSED", message: "The submission deadline has passed" },
      });
    }

    const [updated] = await this.db
      .update(submissions)
      .set({ status: "submitted", submittedAt: new Date(), updatedAt: new Date() })
      .where(eq(submissions.id, submissionId))
      .returning();

    await this.webhooks.trigger(event.id, "submission.received", {
      submissionId: updated.id,
      name: updated.name,
      trackId: updated.trackId,
      submittedAt: updated.submittedAt,
    });

    return updated;
  }

  // FR-SUB-04 — organizer/admin only; the audit trail of draft edits.
  async revisions(submissionId: string, currentUser: CurrentUser) {
    const { event } = await this.loadWithEvent(submissionId);
    if (!isOrganizerOrAdmin(currentUser, event.id)) {
      throw new ForbiddenException();
    }

    return this.db
      .select()
      .from(submissionRevisions)
      .where(eq(submissionRevisions.submissionId, submissionId))
      .orderBy(desc(submissionRevisions.createdAt));
  }
}
