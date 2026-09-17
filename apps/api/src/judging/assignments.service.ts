import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import { and, eq, inArray } from "drizzle-orm";
import type { CreateAssignmentsInput } from "@hackpulse/shared";
import { DB } from "../db/tokens";
import type { Database } from "../db/client";
import { eventRoles, judgeAssignments, judgeTrackScopes, profiles, submissions, teamMembers, tracks, user } from "../db/schema";

@Injectable()
export class AssignmentsService {
  constructor(@Inject(DB) private readonly db: Database) {}

  private async isJudgeScopedToTrack(eventId: string, judgeUserId: string, trackId: string) {
    const [row] = await this.db
      .select({ id: judgeTrackScopes.id })
      .from(judgeTrackScopes)
      .innerJoin(eventRoles, eq(eventRoles.id, judgeTrackScopes.eventRoleId))
      .where(
        and(
          eq(eventRoles.eventId, eventId),
          eq(eventRoles.userId, judgeUserId),
          eq(eventRoles.role, "judge"),
          eq(judgeTrackScopes.trackId, trackId),
        ),
      );
    return !!row;
  }

  private async scopedJudgesForTrack(eventId: string, trackId: string) {
    return this.db
      .select({ judgeUserId: eventRoles.userId })
      .from(judgeTrackScopes)
      .innerJoin(eventRoles, eq(eventRoles.id, judgeTrackScopes.eventRoleId))
      .where(
        and(
          eq(eventRoles.eventId, eventId),
          eq(eventRoles.role, "judge"),
          eq(judgeTrackScopes.trackId, trackId),
        ),
      );
  }

  // FR-JASSIGN-02's "conflict-of-interest exclusion by declared
  // affiliation" — reuses the existing profile workplace field rather than
  // a new one. A conflict is a case-insensitive match between a
  // candidate judge's own workplace and any member of the submitting
  // team's workplace; an empty/unset workplace never matches anything,
  // not even another empty one (two people who both left it blank aren't
  // "affiliated"). The more severe case — a judge who literally IS on the
  // team — can't happen at all: TeamsService blocks an organizer/judge
  // from ever joining a team on their own event, and EventRoleInvitesService
  // blocks the reverse (a participant accepting a judge/organizer invite).
  private async conflictedJudgeIds(teamId: string, candidateJudgeIds: string[]): Promise<Set<string>> {
    if (candidateJudgeIds.length === 0) return new Set();

    const members = await this.db
      .select({ userId: teamMembers.userId })
      .from(teamMembers)
      .where(eq(teamMembers.teamId, teamId));
    if (members.length === 0) return new Set();

    const memberProfiles = await this.db
      .select({ workplace: profiles.workplace })
      .from(profiles)
      .where(inArray(profiles.userId, members.map((m) => m.userId)));
    const memberWorkplaces = new Set(
      memberProfiles.map((p) => p.workplace.trim().toLowerCase()).filter((w) => w.length > 0),
    );
    if (memberWorkplaces.size === 0) return new Set();

    const judgeProfiles = await this.db
      .select({ userId: profiles.userId, workplace: profiles.workplace })
      .from(profiles)
      .where(inArray(profiles.userId, candidateJudgeIds));
    return new Set(
      judgeProfiles.filter((p) => memberWorkplaces.has(p.workplace.trim().toLowerCase())).map((p) => p.userId),
    );
  }

  // FR-JASSIGN-02 — a pair is only ever created if the judge is scoped to
  // the submission's track (ARCHITECTURE.md §6's "structural" half of track
  // isolation: a judge with no assignment outside their track has nothing
  // to leak, regardless of what any read endpoint later does).
  async create(eventId: string, input: CreateAssignmentsInput, assignedByUserId: string) {
    if (input.strategy === "manual") {
      return this.createManual(eventId, input.submissionIds, input.judgeUserIds, assignedByUserId, !!input.force);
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
      const conflicted = force ? new Set<string>() : await this.conflictedJudgeIds(sub.teamId, judgeUserIds);
      for (const judgeUserId of judgeUserIds) {
        const scoped = await this.isJudgeScopedToTrack(eventId, judgeUserId, sub.trackId);
        if (!scoped) {
          skipped.push({
            submissionId: sub.id,
            judgeUserId,
            reason: "judge is not scoped to this submission's track",
          });
          continue;
        }
        // Warn, don't block — unlike track-scoping above, this is
        // organizer-overridable (force: true) since manual assignment is
        // already fully organizer-discretion, and a small event might have
        // no clean judge left for one submission.
        if (conflicted.has(judgeUserId)) {
          skipped.push({
            submissionId: sub.id,
            judgeUserId,
            reason: "conflict of interest — judge shares a declared workplace with a team member",
          });
          continue;
        }

        const [row] = await this.db
          .insert(judgeAssignments)
          .values({ eventId, judgeUserId, submissionId: sub.id, assignedByUserId })
          .onConflictDoNothing()
          .returning();
        if (row) created.push(row);
      }
    }

    return { created, skipped };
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

    const judges = await this.scopedJudgesForTrack(eventId, trackId);
    if (judges.length === 0) {
      throw new BadRequestException({
        error: { code: "VALIDATION_ERROR", message: "No judges are scoped to this track yet" },
      });
    }

    const created = [];
    let offset = 0;
    for (const sub of subs) {
      const conflicted = await this.conflictedJudgeIds(sub.teamId, judges.map((j) => j.judgeUserId));
      const eligibleJudges = conflicted.size === 0 ? judges : judges.filter((j) => !conflicted.has(j.judgeUserId));

      const chosen = new Set<string>();
      for (let i = 0; i < minJudgesPerSubmission && chosen.size < eligibleJudges.length; i++) {
        chosen.add(eligibleJudges[(offset + i) % eligibleJudges.length].judgeUserId);
      }
      // Rotate against the full track pool, not just this submission's
      // eligible subset — otherwise a submission with many conflicted
      // judges would skew whose "turn" is next for every later submission
      // too, defeating the point of rotating in the first place.
      offset = (offset + 1) % judges.length;

      for (const judgeUserId of chosen) {
        const [row] = await this.db
          .insert(judgeAssignments)
          .values({ eventId, judgeUserId, submissionId: sub.id, assignedByUserId })
          .onConflictDoNothing()
          .returning();
        if (row) created.push(row);
      }
    }

    return { created, skipped: [] as unknown[] };
  }

  // FR-JASSIGN-03 — only ever this judge's own assignments.
  async getQueue(eventId: string, judgeUserId: string) {
    return this.db
      .select({ assignment: judgeAssignments, submission: submissions })
      .from(judgeAssignments)
      .innerJoin(submissions, eq(submissions.id, judgeAssignments.submissionId))
      .where(and(eq(judgeAssignments.eventId, eventId), eq(judgeAssignments.judgeUserId, judgeUserId)));
  }

  // FR-DASH-01 — who hasn't started, aggregated in-process (the dataset
  // size a single hackathon event produces doesn't warrant a SQL GROUP BY
  // here; revisit if that stops being true).
  async getProgress(eventId: string) {
    const rows = await this.db
      .select()
      .from(judgeAssignments)
      .where(eq(judgeAssignments.eventId, eventId));

    // Found live: the organizer dashboard's progress table had nothing
    // but the judge's raw account id to display — same class of gap as
    // team members before this. A judge's name is visible only to
    // organizers here (who already have judge-management access to the
    // event), so no additional exposure beyond what the role already grants.
    const judgeIds = [...new Set(rows.map((a) => a.judgeUserId))];
    const judgeNames = judgeIds.length
      ? await this.db.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, judgeIds))
      : [];
    const nameById = new Map(judgeNames.map((j) => [j.id, j.name]));

    const byJudge = new Map<
      string,
      { judgeUserId: string; judgeName: string; total: number; completed: number }
    >();
    const bySubmission = new Map<string, { submissionId: string; assigned: number; completed: number }>();

    for (const a of rows) {
      const j = byJudge.get(a.judgeUserId) ?? {
        judgeUserId: a.judgeUserId,
        judgeName: nameById.get(a.judgeUserId) ?? a.judgeUserId,
        total: 0,
        completed: 0,
      };
      j.total += 1;
      if (a.status === "completed") j.completed += 1;
      byJudge.set(a.judgeUserId, j);

      const s = bySubmission.get(a.submissionId) ?? {
        submissionId: a.submissionId,
        assigned: 0,
        completed: 0,
      };
      s.assigned += 1;
      if (a.status === "completed") s.completed += 1;
      bySubmission.set(a.submissionId, s);
    }

    // Assignment is manual/organizer-triggered and doesn't re-run itself
    // when a submission arrives after the last run — surfacing the count
    // here lets the dashboard nudge the organizer to re-run it, instead of
    // a late submission silently sitting invisible to every judge.
    const assignedSubmissionIds = new Set(rows.map((a) => a.submissionId));
    const submittedRows = await this.db
      .select({ id: submissions.id })
      .from(submissions)
      .innerJoin(tracks, eq(tracks.id, submissions.trackId))
      .where(and(eq(tracks.eventId, eventId), eq(submissions.status, "submitted")));
    const unassignedCount = submittedRows.filter((s) => !assignedSubmissionIds.has(s.id)).length;

    return { byJudge: [...byJudge.values()], bySubmission: [...bySubmission.values()], unassignedCount };
  }
}
