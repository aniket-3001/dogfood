import type { CreateRubricInput } from "@hackpulse/shared";
import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { and, eq } from "drizzle-orm";

import type { Database } from "../db/client";
import {
  criterionScores,
  events,
  normalizedResults,
  rubricCriteria,
  rubrics,
  scores,
} from "../db/schema";
import { DB } from "../db/tokens";

const WEIGHT_SUM_TOLERANCE = 0.001;

@Injectable()
export class RubricsService {
  constructor(@Inject(DB) private readonly db: Database) {}

  // FR-SCORE-01 — weights need not be equal but must sum to 1.0. Checked
  // here, at write time, not left for the scoring math to silently absorb.
  async create(eventId: string, input: CreateRubricInput) {
    const [event] = await this.db.select().from(events).where(eq(events.id, eventId));
    if (!event) {
      throw new NotFoundException();
    }

    const totalWeight = input.criteria.reduce((sum, c) => sum + c.weight, 0);
    if (Math.abs(totalWeight - 1) > WEIGHT_SUM_TOLERANCE) {
      throw new UnprocessableEntityException({
        error: {
          code: "VALIDATION_ERROR",
          message: `Criterion weights must sum to 1.0 (got ${totalWeight.toFixed(4)})`,
        },
      });
    }

    return this.db.transaction(async (tx) => {
      const [rubric] = await tx
        .insert(rubrics)
        .values({
          eventId,
          trackId: input.trackId,
          name: input.name,
          scaleMin: input.scaleMin,
          scaleMax: input.scaleMax,
        })
        .returning();

      const criteria = await tx
        .insert(rubricCriteria)
        .values(
          input.criteria.map((c, i) => ({
            rubricId: rubric.id,
            name: c.name,
            description: c.description,
            weight: c.weight.toString(),
            sortOrder: i,
          })),
        )
        .returning();

      return { ...rubric, criteria };
    });
  }

  // Backs the judge scoring UI: given a submission's track, find which
  // rubric applies (mirrors ScoringService's own track-specific-wins-over-
  // event-wide resolution, kept in sync manually since it's simple enough
  // not to warrant sharing code across two very different call shapes).
  //
  // Defaults to active rubrics only — the judge scoring page calls this
  // same endpoint with no params and must never be offered an archived
  // rubric to score against. The organizer dashboard passes
  // includeArchived to also see (and unarchive) retired ones.
  async listForEvent(eventId: string, includeArchived = false) {
    const eventRubrics = await this.db
      .select()
      .from(rubrics)
      .where(
        includeArchived
          ? eq(rubrics.eventId, eventId)
          : and(eq(rubrics.eventId, eventId), eq(rubrics.archived, false)),
      );
    return Promise.all(
      eventRubrics.map(async (r) => ({
        ...r,
        criteria: await this.db
          .select()
          .from(rubricCriteria)
          .where(eq(rubricCriteria.rubricId, r.id)),
      })),
    );
  }

  async findOne(rubricId: string) {
    const [rubric] = await this.db.select().from(rubrics).where(eq(rubrics.id, rubricId));
    if (!rubric) {
      throw new NotFoundException();
    }
    const criteria = await this.db
      .select()
      .from(rubricCriteria)
      .where(eq(rubricCriteria.rubricId, rubricId));
    return { ...rubric, criteria };
  }

  // Shared by delete/deleteCriterion/archive/unarchive below — each needs
  // the same "does this rubric exist under this event" check before doing
  // anything else, scoped by eventId (not just rubricId) so an organizer
  // can't act on another event's rubric by guessing its id.
  private async findRubricOrThrow(eventId: string, rubricId: string) {
    const [rubric] = await this.db
      .select()
      .from(rubrics)
      .where(and(eq(rubrics.id, rubricId), eq(rubrics.eventId, eventId)));
    if (!rubric) {
      throw new NotFoundException();
    }
    return rubric;
  }

  // Blocked once any judge has scored against the rubric — scores.rubricId
  // has no cascade, so this would otherwise fail as a raw FK violation
  // anyway; checking first gives a clear 409 instead.
  async delete(eventId: string, rubricId: string) {
    await this.findRubricOrThrow(eventId, rubricId);

    const [score] = await this.db
      .select()
      .from(scores)
      .where(eq(scores.rubricId, rubricId))
      .limit(1);
    if (score) {
      throw new ConflictException({
        error: {
          code: "CONFLICT",
          message: "This rubric already has scores against it and can't be deleted",
        },
      });
    }

    // Found live: ScoringService recomputes and stores a normalized_results
    // row the moment a judge submits a score (independent of the
    // publish-results gate — that only gates *visibility*, not
    // computation), and normalized_results.rubric_id has no cascade. A
    // rubric whose only score was later removed by deleting the judge who
    // gave it (see JudgesService.remove) would pass the check above with
    // zero live scores, yet still 500 as a raw FK violation on delete —
    // because the cached normalization row from before the judge was
    // removed still pointed at it. Safe to clear here: we've already
    // confirmed above that no live score justifies keeping it, so any
    // normalized_results rows are just stale computed history at this
    // point, not source-of-truth data.
    await this.db.transaction(async (tx) => {
      await tx.delete(normalizedResults).where(eq(normalizedResults.rubricId, rubricId));
      await tx.delete(rubrics).where(eq(rubrics.id, rubricId));
    });
  }

  // Blocked once any judge has scored this specific criterion —
  // criterionScores cascades from rubricCriteria, so without this check the
  // delete would silently destroy already-recorded scoring data.
  //
  // Also blocked as the rubric's last remaining criterion (a rubric with
  // zero criteria can't be created — CreateRubricInput requires min 1 — so
  // it can't be reduced to one by deletion either), and, critically,
  // rebalances the *remaining* criteria's weights back to summing to 1.0
  // after the delete. Found live: computeRawWeighted() in
  // scoring.service.ts multiplies each score by its criterion's raw weight
  // and sums, with no normalization step — so simply removing a criterion
  // without touching the others (e.g. deleting the 0.3 of [0.5, 0.3, 0.2])
  // would leave every future score on this rubric silently computed
  // against a total weight of 0.7, not 1.0, with no error anywhere. The
  // remaining weights are rescaled proportionally so their *relative*
  // weighting is preserved and they sum back to exactly 1.0.
  async deleteCriterion(eventId: string, rubricId: string, criterionId: string) {
    await this.findRubricOrThrow(eventId, rubricId);

    const allCriteria = await this.db
      .select()
      .from(rubricCriteria)
      .where(eq(rubricCriteria.rubricId, rubricId));
    const criterion = allCriteria.find((c) => c.id === criterionId);
    if (!criterion) {
      throw new NotFoundException();
    }

    if (allCriteria.length <= 1) {
      throw new ConflictException({
        error: {
          code: "CONFLICT",
          message: "Can't delete a rubric's last criterion. Delete the whole rubric instead",
        },
      });
    }

    const [criterionScore] = await this.db
      .select()
      .from(criterionScores)
      .where(eq(criterionScores.rubricCriterionId, criterionId))
      .limit(1);
    if (criterionScore) {
      throw new ConflictException({
        error: {
          code: "CONFLICT",
          message: "This criterion already has scores against it and can't be deleted",
        },
      });
    }

    const remaining = allCriteria.filter((c) => c.id !== criterionId);
    const remainingSum = remaining.reduce((sum, c) => sum + Number(c.weight), 0);

    await this.db.transaction(async (tx) => {
      await tx.delete(rubricCriteria).where(eq(rubricCriteria.id, criterionId));
      for (const c of remaining) {
        // weight is numeric(5,4) — rounded explicitly rather than relying
        // on Postgres's implicit truncation of a long float string.
        const rebalanced =
          remainingSum > 0 ? Number(c.weight) / remainingSum : 1 / remaining.length;
        await tx
          .update(rubricCriteria)
          .set({ weight: rebalanced.toFixed(4) })
          .where(eq(rubricCriteria.id, c.id));
      }
    });
  }

  // The non-destructive alternative to delete() once scores exist: stops
  // the rubric being offered for new scoring (listForEvent excludes it by
  // default, and scoring.service.ts's resolveRubric skips it too) without
  // touching any existing score data.
  async archive(eventId: string, rubricId: string) {
    await this.findRubricOrThrow(eventId, rubricId);
    const [updated] = await this.db
      .update(rubrics)
      .set({ archived: true })
      .where(eq(rubrics.id, rubricId))
      .returning();
    return updated;
  }

  async unarchive(eventId: string, rubricId: string) {
    await this.findRubricOrThrow(eventId, rubricId);
    const [updated] = await this.db
      .update(rubrics)
      .set({ archived: false })
      .where(eq(rubrics.id, rubricId))
      .returning();
    return updated;
  }
}
