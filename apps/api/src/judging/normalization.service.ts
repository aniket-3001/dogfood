import { Inject, Injectable } from "@nestjs/common";
import { and, desc, eq, inArray } from "drizzle-orm";
import { DB } from "../db/tokens";
import type { Database } from "../db/client";
import { judgeAssignments, normalizedResults, scores, user } from "../db/schema";

// Below this, a judge's per-submission z-scores are treated as identical
// for divergence purposes — avoids flagging "-0.28 vs -0.31" as somehow
// different from a true tie due to floating-point noise.
const NEAR_ZERO_VARIANCE_THRESHOLD = 0.001;
// Fewer shared submissions than this and a correlation coefficient is
// mostly noise (with 2 points, correlation is always exactly +1 or -1).
const MIN_SHARED_SUBMISSIONS_FOR_CORRELATION = 3;
// Pearson correlation below this between a judge's own z-scores and their
// peers' mean z-score on the same submissions is treated as "systematic
// divergence," not just disagreement — a judge who's simply pickier scores
// everything lower but still ranks submissions the same way as peers,
// which normalization already corrects for; this catches a judge whose
// *relative ordering* of submissions runs opposite to consensus.
const DIVERGENCE_CORRELATION_THRESHOLD = -0.3;

function pearsonCorrelation(a: number[], b: number[]): number {
  const n = a.length;
  const meanA = a.reduce((s, v) => s + v, 0) / n;
  const meanB = b.reduce((s, v) => s + v, 0) / n;
  let cov = 0;
  let varA = 0;
  let varB = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    cov += da * db;
    varA += da * da;
    varB += db * db;
  }
  // Either side has zero variance (e.g. a near-zero-variance judge, whose
  // z-scores are already flagged separately) — no ordering signal to
  // correlate, so no divergence claim either way.
  if (varA === 0 || varB === 0) return 0;
  return cov / Math.sqrt(varA * varB);
}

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

  // FR-NORM-04 — surfaces two independent signals for organizer review;
  // normalization already absorbs the *mathematical* effect of either one
  // (see the class doc), this is what lets a human decide whether to
  // actually talk to that judge. Recomputes per-judge z-scores the same
  // way recompute() does rather than reading normalizedResults back, since
  // that table only stores the aggregated per-submission mean, not each
  // judge's individual z-score that fed into it.
  async getOutlierJudges(rubricId: string) {
    const submitted = await this.db
      .select({
        rawWeightedScore: scores.rawWeightedScore,
        submissionId: judgeAssignments.submissionId,
        judgeUserId: judgeAssignments.judgeUserId,
      })
      .from(scores)
      .innerJoin(judgeAssignments, eq(judgeAssignments.id, scores.judgeAssignmentId))
      .where(and(eq(scores.rubricId, rubricId), eq(scores.status, "submitted")));

    if (submitted.length === 0) return [];

    const byJudge = new Map<string, number[]>();
    for (const row of submitted) {
      const arr = byJudge.get(row.judgeUserId) ?? [];
      arr.push(Number(row.rawWeightedScore));
      byJudge.set(row.judgeUserId, arr);
    }

    const judgeStats = new Map<string, { mean: number; stddev: number }>();
    for (const [judgeId, values] of byJudge) {
      const mean = values.reduce((a, b) => a + b, 0) / values.length;
      const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
      judgeStats.set(judgeId, { mean, stddev: Math.sqrt(variance) });
    }

    // z-score per (judge, submission), plus the inverse index (per
    // submission, every judge's z) needed to compute each judge's peers'
    // mean without them.
    const zByJudge = new Map<string, Map<string, number>>();
    const judgesBySubmission = new Map<string, { judgeUserId: string; z: number }[]>();
    for (const row of submitted) {
      const stats = judgeStats.get(row.judgeUserId)!;
      const raw = Number(row.rawWeightedScore);
      const z = stats.stddev === 0 ? 0 : (raw - stats.mean) / stats.stddev;

      const inner = zByJudge.get(row.judgeUserId) ?? new Map();
      inner.set(row.submissionId, z);
      zByJudge.set(row.judgeUserId, inner);

      const peers = judgesBySubmission.get(row.submissionId) ?? [];
      peers.push({ judgeUserId: row.judgeUserId, z });
      judgesBySubmission.set(row.submissionId, peers);
    }

    const judgeIds = [...byJudge.keys()];
    const names = await this.db.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, judgeIds));
    const nameById = new Map(names.map((n) => [n.id, n.name]));

    const flagged: {
      judgeUserId: string;
      judgeName: string;
      scoreCount: number;
      nearZeroVariance: boolean;
      divergesFromPeers: boolean;
      correlationWithPeers: number | null;
    }[] = [];

    for (const judgeId of judgeIds) {
      const stats = judgeStats.get(judgeId)!;
      const scoreCount = byJudge.get(judgeId)!.length;
      const nearZeroVariance = scoreCount >= 2 && stats.stddev < NEAR_ZERO_VARIANCE_THRESHOLD;

      const mine: number[] = [];
      const peerMeans: number[] = [];
      for (const [submissionId, z] of zByJudge.get(judgeId)!) {
        const others = judgesBySubmission.get(submissionId)!.filter((p) => p.judgeUserId !== judgeId);
        if (others.length === 0) continue;
        mine.push(z);
        peerMeans.push(others.reduce((s, p) => s + p.z, 0) / others.length);
      }

      let correlationWithPeers: number | null = null;
      let divergesFromPeers = false;
      if (mine.length >= MIN_SHARED_SUBMISSIONS_FOR_CORRELATION) {
        correlationWithPeers = pearsonCorrelation(mine, peerMeans);
        divergesFromPeers = correlationWithPeers < DIVERGENCE_CORRELATION_THRESHOLD;
      }

      if (nearZeroVariance || divergesFromPeers) {
        flagged.push({
          judgeUserId: judgeId,
          judgeName: nameById.get(judgeId) ?? judgeId,
          scoreCount,
          nearZeroVariance,
          divergesFromPeers,
          correlationWithPeers,
        });
      }
    }

    return flagged;
  }
}
