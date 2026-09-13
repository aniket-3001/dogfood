import { Inject, Injectable, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import { eq } from "drizzle-orm";
import type { CreateRubricInput } from "@hackpulse/shared";
import { DB } from "../db/tokens";
import type { Database } from "../db/client";
import { events, rubricCriteria, rubrics } from "../db/schema";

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
  async listForEvent(eventId: string) {
    const eventRubrics = await this.db.select().from(rubrics).where(eq(rubrics.eventId, eventId));
    return Promise.all(
      eventRubrics.map(async (r) => ({
        ...r,
        criteria: await this.db.select().from(rubricCriteria).where(eq(rubricCriteria.rubricId, r.id)),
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
}
