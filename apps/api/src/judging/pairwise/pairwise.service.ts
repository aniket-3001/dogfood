import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, desc, eq } from "drizzle-orm";
import type { CurrentUser, PairwiseCompareInput } from "@hackpulse/shared";
import { DB } from "../../db/tokens";
import type { Database } from "../../db/client";
import { eventRoles, judgeTrackScopes, pairwiseComparisons, pairwiseRankings, submissions } from "../../db/schema";
import { rank, bootstrapConfidenceIntervals, type Comparison } from "./bradley-terry";

@Injectable()
export class PairwiseService {
  constructor(@Inject(DB) private readonly db: Database) {}

  private async assertJudgeScoped(eventId: string, trackId: string, judgeUserId: string) {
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
    if (!row) {
      throw new ForbiddenException();
    }
  }

  // FR-PAIR-03 — prefers pairs this judge hasn't seen, weighted toward the
  // submissions they've compared least, rather than pure random sampling.
  async getNextPair(eventId: string, trackId: string, judgeUserId: string) {
    await this.assertJudgeScoped(eventId, trackId, judgeUserId);

    const subs = await this.db
      .select()
      .from(submissions)
      .where(and(eq(submissions.trackId, trackId), eq(submissions.status, "submitted")));
    if (subs.length < 2) {
      throw new BadRequestException({
        error: { code: "VALIDATION_ERROR", message: "Need at least two submitted projects in this track" },
      });
    }

    const prior = await this.db
      .select()
      .from(pairwiseComparisons)
      .where(and(eq(pairwiseComparisons.trackId, trackId), eq(pairwiseComparisons.judgeUserId, judgeUserId)));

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

    // This judge has already compared every possible pair at least once —
    // fall back to the least-compared pair rather than refusing to serve one.
    return { submissionA: sorted[0], submissionB: sorted[1] };
  }

  async compare(eventId: string, input: PairwiseCompareInput, judgeUserId: string) {
    await this.assertJudgeScoped(eventId, input.trackId, judgeUserId);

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
    if (items.length === 0) return;

    const rows = await this.db
      .select()
      .from(pairwiseComparisons)
      .where(and(eq(pairwiseComparisons.eventId, eventId), eq(pairwiseComparisons.trackId, trackId)));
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

    const latest = new Map<string, (typeof rows)[number]>();
    for (const row of rows) {
      if (!latest.has(row.submissionId)) latest.set(row.submissionId, row);
    }
    return [...latest.values()].sort((a, b) => a.rank - b.rank);
  }
}
