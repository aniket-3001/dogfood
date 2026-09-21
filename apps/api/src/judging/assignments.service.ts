import type { CreateAssignmentsInput } from "@hackpulse/shared";
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { and, eq, inArray } from "drizzle-orm";

import { JudgeTrackScopeService } from "../common/judge-track-scope.service";
import type { Database } from "../db/client";
import {
  events,
  judgeAssignments,
  profiles,
  submissions,
  teamMembers,
  tracks,
  user,
} from "../db/schema";
import { DB } from "../db/tokens";

@Injectable()
export class AssignmentsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly judgeTrackScope: JudgeTrackScopeService,
  ) {}

  // FR-JASSIGN-02: conflict-of-interest exclusion by declared affiliation.
  // A conflict is a case-insensitive workplace match between a candidate
  // judge and any team member; two blank workplaces never match each
  // other. A judge who's actually on the team can't happen at all, since
  // TeamsService and EventRoleInvitesService both block that combination.
  private async conflictedJudgeIds(
    teamId: string,
    candidateJudgeIds: string[],
  ): Promise<Set<string>> {
    if (candidateJudgeIds.length === 0) {
      return new Set();
    }

    const members = await this.db
      .select({ userId: teamMembers.userId })
      .from(teamMembers)
      .where(eq(teamMembers.teamId, teamId));
    if (members.length === 0) {
      return new Set();
    }

    const memberProfiles = await this.db
      .select({ workplace: profiles.workplace })
      .from(profiles)
      .where(
        inArray(
          profiles.userId,
          members.map((m) => m.userId),
        ),
      );
    const memberWorkplaces = new Set(
      memberProfiles.map((p) => p.workplace.trim().toLowerCase()).filter((w) => w.length > 0),
    );
    if (memberWorkplaces.size === 0) {
      return new Set();
    }

    const judgeProfiles = await this.db
      .select({ userId: profiles.userId, workplace: profiles.workplace })
      .from(profiles)
      .where(inArray(profiles.userId, candidateJudgeIds));
    return new Set(
      judgeProfiles
        .filter((p) => memberWorkplaces.has(p.workplace.trim().toLowerCase()))
        .map((p) => p.userId),
    );
  }

  // FR-JASSIGN-02: a pair is only ever created if the judge is scoped to
  // the submission's track (ARCHITECTURE.md §6's structural half of track
  // isolation).
  // Found live, requested explicitly: nothing stopped an organizer from
  // assigning judges while submissions were still coming in. Beyond being
  // premature, createAlgorithmic doesn't "top up" an existing assignment
  // (it always adds minJudgesPerSubmission more), so an early run followed
  // by a second one after more submissions arrive risks over-assigning the
  // ones already covered. Gating on submissionCloseAt, not judgingOpenAt
  // (which is guaranteed >= submissionCloseAt anyway): organizers still get
  // the gap between "submissions are final" and "judging opens" to actually
  // do the assignment before scoring starts.
  // Automatic mode (submissionCloseAt set): the timestamp is the truth.
  // Manual mode (null): there's no separate "assignment window" between
  // submissions closing and judging opening — assignment is allowed once
  // status has moved to "judging", same as scoring itself.
  private async assertSubmissionsClosed(eventId: string) {
    const [event] = await this.db.select().from(events).where(eq(events.id, eventId));
    if (!event) {
      throw new NotFoundException();
    }
    if (event.submissionCloseAt === null) {
      if (event.status !== "judging") {
        throw new ConflictException({
          error: {
            code: "SUBMISSIONS_STILL_OPEN",
            message: "Judges can't be assigned until the event moves to judging",
          },
        });
      }
      return;
    }
    if (new Date() < event.submissionCloseAt) {
      throw new ConflictException({
        error: {
          code: "SUBMISSIONS_STILL_OPEN",
          message: "Judges can't be assigned until the submission deadline has passed",
        },
      });
    }
  }

  async create(eventId: string, input: CreateAssignmentsInput, assignedByUserId: string) {
    await this.assertSubmissionsClosed(eventId);
    if (input.strategy === "manual") {
      return this.createManual(
        eventId,
        input.submissionIds,
        input.judgeUserIds,
        assignedByUserId,
        !!input.force,
      );
    }
    return this.createAlgorithmic(
      eventId,
      input.trackId,
      input.minJudgesPerSubmission,
      assignedByUserId,
    );
  }

  private async createManual(
    eventId: string,
    submissionIds: string[],
    judgeUserIds: string[],
    assignedByUserId: string,
    force: boolean,
  ) {
    const subs = await this.db
      .select()
      .from(submissions)
      .where(inArray(submissions.id, submissionIds));

    const created = [];
    const skipped: { submissionId: string; judgeUserId: string; reason: string }[] = [];

    for (const sub of subs) {
      const conflicted = force
        ? new Set<string>()
        : await this.conflictedJudgeIds(sub.teamId, judgeUserIds);
      for (const judgeUserId of judgeUserIds) {
        const scoped = await this.judgeTrackScope.isScoped(eventId, judgeUserId, sub.trackId);
        if (!scoped) {
          skipped.push({
            submissionId: sub.id,
            judgeUserId,
            reason: "judge is not scoped to this submission's track",
          });
          continue;
        }
        // Warn, don't block: organizer-overridable (force: true), since a
        // small event might have no unconflicted judge left for one
        // submission.
        if (conflicted.has(judgeUserId)) {
          skipped.push({
            submissionId: sub.id,
            judgeUserId,
            reason: "conflict of interest: judge shares a declared workplace with a team member",
          });
          continue;
        }

        const row = await this.insertAssignmentIfNew(
          eventId,
          judgeUserId,
          sub.id,
          assignedByUserId,
        );
        if (row) {
          created.push(row);
        }
      }
    }

    return { created, skipped };
  }

  // Shared by createManual and createAlgorithmic: both hit the same
  // unique(judge, submission) constraint, and an existing pair is a no-op,
  // not an error.
  private async insertAssignmentIfNew(
    eventId: string,
    judgeUserId: string,
    submissionId: string,
    assignedByUserId: string,
  ) {
    const [row] = await this.db
      .insert(judgeAssignments)
      .values({ eventId, judgeUserId, submissionId, assignedByUserId })
      .onConflictDoNothing()
      .returning();
    return row;
  }

  private async createAlgorithmic(
    eventId: string,
    trackId: string,
    minJudgesPerSubmission: number,
    assignedByUserId: string,
  ) {
    const subs = await this.db
      .select()
      .from(submissions)
      .where(and(eq(submissions.trackId, trackId), eq(submissions.status, "submitted")));

    const judges = await this.judgeTrackScope.scopedJudgesForTrack(eventId, trackId);
    if (judges.length === 0) {
      throw new BadRequestException({
        error: { code: "VALIDATION_ERROR", message: "No judges are scoped to this track yet" },
      });
    }

    const created = [];
    let offset = 0;
    for (const sub of subs) {
      const conflicted = await this.conflictedJudgeIds(
        sub.teamId,
        judges.map((j) => j.judgeUserId),
      );
      const eligibleJudges =
        conflicted.size === 0 ? judges : judges.filter((j) => !conflicted.has(j.judgeUserId));

      const chosen = new Set<string>();
      for (let i = 0; i < minJudgesPerSubmission && chosen.size < eligibleJudges.length; i++) {
        chosen.add(eligibleJudges[(offset + i) % eligibleJudges.length].judgeUserId);
      }
      // Rotate against the full track pool, not just this submission's
      // eligible subset, so a submission with many conflicted judges
      // doesn't skew whose turn is next for every later one too.
      offset = (offset + 1) % judges.length;

      for (const judgeUserId of chosen) {
        const row = await this.insertAssignmentIfNew(
          eventId,
          judgeUserId,
          sub.id,
          assignedByUserId,
        );
        if (row) {
          created.push(row);
        }
      }
    }

    return { created, skipped: [] as unknown[] };
  }

  // FR-JASSIGN-03: only ever this judge's own assignments.
  async getQueue(eventId: string, judgeUserId: string) {
    return this.db
      .select({ assignment: judgeAssignments, submission: submissions })
      .from(judgeAssignments)
      .innerJoin(submissions, eq(submissions.id, judgeAssignments.submissionId))
      .where(
        and(eq(judgeAssignments.eventId, eventId), eq(judgeAssignments.judgeUserId, judgeUserId)),
      );
  }

  // FR-DASH-01: who hasn't started, aggregated in-process rather than a
  // SQL GROUP BY, since a single event's dataset is small enough for it.
  async getProgress(eventId: string) {
    const rows = await this.db
      .select()
      .from(judgeAssignments)
      .where(eq(judgeAssignments.eventId, eventId));

    // Judge name is included here for the organizer dashboard; safe since
    // organizers already have judge-management access to the event.
    const judgeIds = [...new Set(rows.map((a) => a.judgeUserId))];
    const judgeNames = judgeIds.length
      ? await this.db
          .select({ id: user.id, name: user.name })
          .from(user)
          .where(inArray(user.id, judgeIds))
      : [];
    const nameById = new Map(judgeNames.map((j) => [j.id, j.name]));

    const byJudge = new Map<
      string,
      { judgeUserId: string; judgeName: string; total: number; completed: number }
    >();
    const bySubmission = new Map<
      string,
      { submissionId: string; assigned: number; completed: number }
    >();

    for (const a of rows) {
      const j = byJudge.get(a.judgeUserId) ?? {
        judgeUserId: a.judgeUserId,
        judgeName: nameById.get(a.judgeUserId) ?? a.judgeUserId,
        total: 0,
        completed: 0,
      };
      j.total += 1;
      if (a.status === "completed") {
        j.completed += 1;
      }
      byJudge.set(a.judgeUserId, j);

      const s = bySubmission.get(a.submissionId) ?? {
        submissionId: a.submissionId,
        assigned: 0,
        completed: 0,
      };
      s.assigned += 1;
      if (a.status === "completed") {
        s.completed += 1;
      }
      bySubmission.set(a.submissionId, s);
    }

    // Assignment doesn't re-run itself when a submission arrives after the
    // last run, so this count lets the dashboard nudge the organizer to
    // re-run it instead of the submission silently sitting unassigned.
    const assignedSubmissionIds = new Set(rows.map((a) => a.submissionId));
    const submittedRows = await this.db
      .select({ id: submissions.id })
      .from(submissions)
      .innerJoin(tracks, eq(tracks.id, submissions.trackId))
      .where(and(eq(tracks.eventId, eventId), eq(submissions.status, "submitted")));
    const unassignedCount = submittedRows.filter((s) => !assignedSubmissionIds.has(s.id)).length;

    return {
      byJudge: [...byJudge.values()],
      bySubmission: [...bySubmission.values()],
      unassignedCount,
    };
  }
}
