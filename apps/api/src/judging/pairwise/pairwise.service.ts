import type { PairwiseCompareInput } from "@hackpulse/shared";
import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, desc, eq, inArray } from "drizzle-orm";

import { AuditService } from "../../audit/audit.service";
import { JudgeTrackScopeService } from "../../common/judge-track-scope.service";
import type { Database } from "../../db/client";
import { pairwiseComparisons, pairwiseRankings, submissions, tracks } from "../../db/schema";
import { DB } from "../../db/tokens";
import { assertJudgingWindowOpen } from "../judging-window.util";
import { latestByKey } from "../latest-by-key.util";
import { bootstrapConfidenceIntervals, type Comparison, rank } from "./bradley-terry";

@Injectable()
export class PairwiseService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
    private readonly judgeTrackScope: JudgeTrackScopeService,
  ) {}

  // FR-PAIR-03: prefers unseen pairs weighted toward least-compared submissions.
  // Track scope is enforced upstream by TrackScopeGuard.
  async getNextPair(eventId: string, trackId: string, judgeUserId: string) {
    const subs = await this.db
      .select()
      .from(submissions)
      .where(and(eq(submissions.trackId, trackId), eq(submissions.status, "submitted")));
    if (subs.length < 2) {
      throw new BadRequestException({
        error: {
          code: "VALIDATION_ERROR",
          message: "Need at least two submitted projects in this track",
        },
      });
    }

    const prior = await this.db
      .select()
      .from(pairwiseComparisons)
      .where(
        and(
          eq(pairwiseComparisons.trackId, trackId),
          eq(pairwiseComparisons.judgeUserId, judgeUserId),
        ),
      );

    const countBySubmission = new Map(subs.map((s) => [s.id, 0]));
    const comparedPairs = new Set<string>();
    for (const c of prior) {
      countBySubmission.set(c.submissionAId, (countBySubmission.get(c.submissionAId) ?? 0) + 1);
      countBySubmission.set(c.submissionBId, (countBySubmission.get(c.submissionBId) ?? 0) + 1);
      comparedPairs.add([c.submissionAId, c.submissionBId].sort().join("|"));
    }

    const sorted = [...subs].sort(
      (x, y) => (countBySubmission.get(x.id) ?? 0) - (countBySubmission.get(y.id) ?? 0),
    );

    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const key = [sorted[i].id, sorted[j].id].sort().join("|");
        if (!comparedPairs.has(key)) {
          return { submissionA: sorted[i], submissionB: sorted[j] };
        }
      }
    }

    // Fall back to least-compared pair if all pairs have been compared at least once.
    return { submissionA: sorted[0], submissionB: sorted[1] };
  }

  // Found live: the notifications bell's "you have pending judging work"
  // reminder only ever checked the rubric-mode assignment queue
  // (judgeAssignments), which pairwise mode never populates at all --
  // no assignment concept exists there, only track scope. A pairwise
  // judge got no reminder, ever, ended session or not, since queue always
  // came back empty for them. getNextPair itself never "runs out" (it
  // re-serves the least-compared pair once every pair's been seen at
  // least once, by design -- more comparisons always sharpen the
  // ranking), so "remaining" here means something more specific than
  // rubric mode's assignment-based completion: the count of pairs this
  // judge hasn't compared *even once* yet, per scoped track. Reaching 0
  // isn't "finished" in an absolute sense, just "you've now weighed in on
  // every pair at least once" -- the honest analog available for a mode
  // that's deliberately open-ended.
  async getProgressForJudge(eventId: string, judgeUserId: string) {
    const scopedTrackIds = await this.judgeTrackScope.scopedTracksForJudge(eventId, judgeUserId);
    if (scopedTrackIds.length === 0) {
      return [];
    }

    const scopedTracks = await this.db
      .select({ id: tracks.id, name: tracks.name })
      .from(tracks)
      .where(inArray(tracks.id, scopedTrackIds));

    return Promise.all(
      scopedTracks.map(async (track) => {
        const subs = await this.db
          .select({ id: submissions.id })
          .from(submissions)
          .where(and(eq(submissions.trackId, track.id), eq(submissions.status, "submitted")));
        const n = subs.length;
        const totalPairs = n >= 2 ? (n * (n - 1)) / 2 : 0;

        const prior = await this.db
          .select()
          .from(pairwiseComparisons)
          .where(
            and(
              eq(pairwiseComparisons.trackId, track.id),
              eq(pairwiseComparisons.judgeUserId, judgeUserId),
            ),
          );
        const comparedPairs = new Set(
          prior.map((c) => [c.submissionAId, c.submissionBId].sort().join("|")),
        );
        const remaining = Math.max(0, totalPairs - comparedPairs.size);

        return { trackId: track.id, trackName: track.name, remaining, totalPairs };
      }),
    );
  }

  async compare(eventId: string, input: PairwiseCompareInput, judgeUserId: string) {
    await assertJudgingWindowOpen(this.db, this.audit, eventId, judgeUserId, "pairwise_compare");

    const subs = await this.db
      .select({ id: submissions.id })
      .from(submissions)
      .where(eq(submissions.trackId, input.trackId));
    const validIds = new Set(subs.map((s) => s.id));
    if (!validIds.has(input.submissionA) || !validIds.has(input.submissionB)) {
      throw new NotFoundException();
    }

    const [row] = await this.db
      .insert(pairwiseComparisons)
      .values({
        eventId,
        trackId: input.trackId,
        judgeUserId,
        submissionAId: input.submissionA,
        submissionBId: input.submissionB,
        winner: input.winner,
      })
      .returning();

    await this.recompute(eventId, input.trackId);
    return row;
  }

  async recompute(eventId: string, trackId: string) {
    const subs = await this.db
      .select({ id: submissions.id })
      .from(submissions)
      .where(and(eq(submissions.trackId, trackId), eq(submissions.status, "submitted")));
    const items = subs.map((s) => s.id);
    if (items.length === 0) {
      return;
    }

    const rows = await this.db
      .select()
      .from(pairwiseComparisons)
      .where(
        and(eq(pairwiseComparisons.eventId, eventId), eq(pairwiseComparisons.trackId, trackId)),
      );
    const comparisons: Comparison[] = rows.map((r) => ({
      a: r.submissionAId,
      b: r.submissionBId,
      winner: r.winner,
    }));

    const ranked = rank(items, comparisons, 150);
    const ci = bootstrapConfidenceIntervals(items, comparisons, { iterations: 80, samples: 80 });

    await this.db.transaction(async (tx) => {
      for (const r of ranked) {
        const bounds = ci.get(r.item) ?? { low: r.strength, high: r.strength };
        await tx.insert(pairwiseRankings).values({
          eventId,
          trackId,
          submissionId: r.item,
          btStrength: r.strength.toFixed(6),
          rank: r.rank,
          ciLow: bounds.low.toFixed(6),
          ciHigh: bounds.high.toFixed(6),
        });
      }
    });
  }

  async getRankings(eventId: string, trackId: string) {
    const rows = await this.db
      .select()
      .from(pairwiseRankings)
      .where(and(eq(pairwiseRankings.eventId, eventId), eq(pairwiseRankings.trackId, trackId)))
      .orderBy(desc(pairwiseRankings.computedAt));

    return latestByKey(rows, (r) => r.submissionId);
  }
}
