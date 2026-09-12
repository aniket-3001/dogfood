import { Inject, Injectable } from "@nestjs/common";
import { and, desc, eq } from "drizzle-orm";
import { DB } from "../db/tokens";
import type { Database } from "../db/client";
import { judgeAssignments, normalizedResults, scores } from "../db/schema";

/**
 * Cross-judge normalization (FR-NORM). Method: per-judge z-score.
 *
 * Raw weighted scores are not comparable across judges — a judge who
 * scores everything a 4 and one who scores everything a 2 are not
 * necessarily disagreeing about quality, they may just anchor differently.
 * For each judge j, over every score they've submitted under this rubric,
 * compute their own mean μ_j and population standard deviation σ_j. A raw
 * score r from judge j normalizes to (r − μ_j) / σ_j — how many of *that
 * judge's own* standard deviations above or below their personal average
 * this particular score is. A submission's normalized score is the mean of
 * its normalized scores across every judge who scored it, which is what
 * gets ranked. σ_j = 0 (a judge who gave every score they've submitted the
 * same value) normalizes to 0 — the "everyone's a 3" judge stops moving
 * anyone's rank rather than dividing by zero or being silently averaged in
 * at face value; JUDGING.md documents this as the deliberate answer to the
 * low-effort-judging failure mode named in the brief. See
 * `getNormalizationProof` for the raw-vs-normalized-vs-rank-change view.
 */
@Injectable()
export class NormalizationService {
  constructor(@Inject(DB) private readonly db: Database) {}

  async recompute(rubricId: string) {
    const submitted = await this.db
      .select({
        rawWeightedScore: scores.rawWeightedScore,
        submissionId: judgeAssignments.submissionId,
        judgeUserId: judgeAssignments.judgeUserId,
      })
      .from(scores)
      .innerJoin(judgeAssignments, eq(judgeAssignments.id, scores.judgeAssignmentId))
      .where(and(eq(scores.rubricId, rubricId), eq(scores.status, "submitted")));

    if (submitted.length === 0) {
      return;
    }

    const byJudge = new Map<string, number[]>();
    for (const row of submitted) {
      const raw = Number(row.rawWeightedScore);
      const arr = byJudge.get(row.judgeUserId) ?? [];
      arr.push(raw);
      byJudge.set(row.judgeUserId, arr);
    }

    const judgeStats = new Map<string, { mean: number; stddev: number }>();
    for (const [judgeId, values] of byJudge) {
      const mean = values.reduce((a, b) => a + b, 0) / values.length;
      const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
      judgeStats.set(judgeId, { mean, stddev: Math.sqrt(variance) });
    }

    const bySubmission = new Map<string, { raw: number[]; normalized: number[] }>();
    for (const row of submitted) {
      const raw = Number(row.rawWeightedScore);
      const stats = judgeStats.get(row.judgeUserId)!;
      const normalized = stats.stddev === 0 ? 0 : (raw - stats.mean) / stats.stddev;
      const entry = bySubmission.get(row.submissionId) ?? { raw: [], normalized: [] };
      entry.raw.push(raw);
      entry.normalized.push(normalized);
      bySubmission.set(row.submissionId, entry);
    }

    const aggregated = [...bySubmission.entries()]
      .map(([submissionId, { raw, normalized }]) => ({
        submissionId,
        rawMean: raw.reduce((a, b) => a + b, 0) / raw.length,
        normalizedMean: normalized.reduce((a, b) => a + b, 0) / normalized.length,
      }))
      .sort((a, b) => b.normalizedMean - a.normalizedMean);

    await this.db.transaction(async (tx) => {
      for (let i = 0; i < aggregated.length; i++) {
        const a = aggregated[i];
        await tx.insert(normalizedResults).values({
          submissionId: a.submissionId,
          rubricId,
          method: "z_score",
          rawMean: a.rawMean.toString(),
          normalizedMean: a.normalizedMean.toString(),
          rank: i + 1,
        });
      }
    });
  }

  /** Latest computed row per submission — recompute() is append-only, so
   * history survives, but only the most recent rank is "the" result. */
  async getResults(rubricId: string) {
    const rows = await this.db
      .select()
      .from(normalizedResults)
      .where(eq(normalizedResults.rubricId, rubricId))
      .orderBy(desc(normalizedResults.computedAt));

    const latest = new Map<string, (typeof rows)[number]>();
    for (const row of rows) {
      if (!latest.has(row.submissionId)) {
        latest.set(row.submissionId, row);
      }
    }
    return [...latest.values()].sort((a, b) => a.rank - b.rank);
  }

  // Normalization Proof bonus: raw scores, normalized scores, and the
  // ranking change side by side, on real data.
  async getNormalizationProof(rubricId: string) {
    const results = await this.getResults(rubricId);
    const byRawDesc = [...results].sort((a, b) => Number(b.rawMean) - Number(a.rawMean));
    const rawRank = new Map(byRawDesc.map((r, i) => [r.submissionId, i + 1]));

    return results.map((r) => ({
      submissionId: r.submissionId,
      rawMean: Number(r.rawMean),
      normalizedMean: Number(r.normalizedMean),
      rankByRawAlone: rawRank.get(r.submissionId)!,
      rankByNormalized: r.rank,
      rankChanged: rawRank.get(r.submissionId) !== r.rank,
    }));
  }
}
