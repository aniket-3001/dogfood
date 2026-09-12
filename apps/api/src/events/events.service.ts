import { ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, desc, eq, inArray, isNotNull, ne, or } from "drizzle-orm";
import type { CreateEventInput, CreateTrackInput, CurrentUser, UpdateEventInput } from "@hackpulse/shared";
import { DB } from "../db/database.module";
import type { Database } from "../db/client";
import { eventRoles, events, submissions, teams, tracks } from "../db/schema";

const DATE_FIELDS = [
  "registrationOpenAt",
  "registrationCloseAt",
  "submissionOpenAt",
  "submissionCloseAt",
  "judgingOpenAt",
  "judgingCloseAt",
  "resultsPublishAt",
] as const;

type DateField = (typeof DATE_FIELDS)[number];

/** The shared schema carries deadlines as ISO strings on the wire (FR-EVT);
 * Drizzle's timestamp columns want Date objects going in. Only the known
 * deadline fields are remapped — every other field passes through as-is. */
function withParsedDates<T extends Partial<Record<DateField, string | null | undefined>>>(
  input: T,
): Omit<T, DateField> & { [K in DateField & keyof T]: Date | null | undefined } {
  const out: Record<string, unknown> = { ...input };
  for (const field of DATE_FIELDS) {
    const value = out[field];
    if (typeof value === "string") {
      out[field] = new Date(value);
    }
  }
  return out as Omit<T, DateField> & { [K in DateField & keyof T]: Date | null | undefined };
}

@Injectable()
export class EventsService {
  constructor(@Inject(DB) private readonly db: Database) {}

  // FR-EVT-01 — creator becomes organizer, atomically with event creation.
  async create(input: CreateEventInput, ownerUserId: string) {
    return this.db.transaction(async (tx) => {
      const [event] = await tx
        .insert(events)
        .values({ ...withParsedDates(input), ownerUserId } as typeof events.$inferInsert)
        .returning();

      await tx.insert(eventRoles).values({
        eventId: event.id,
        userId: ownerUserId,
        role: "organizer",
      });

      return event;
    });
  }

  // FR-GAL-03 / FR-EVT — a draft event is visible only to a caller holding
  // a role on it (or a global admin); anything past draft is publicly
  // listed. Filtered in SQL, not fetched-then-discarded.
  async list(currentUser: CurrentUser | null) {
    if (currentUser?.isAdmin) {
      return this.db.select().from(events);
    }

    const ownedEventIds = currentUser?.eventRoles.map((r) => r.eventId) ?? [];
    const visibility =
      ownedEventIds.length > 0
        ? or(ne(events.status, "draft"), inArray(events.id, ownedEventIds))
        : ne(events.status, "draft");

    return this.db.select().from(events).where(visibility);
  }

  async findOne(eventId: string, currentUser: CurrentUser | null) {
    const [event] = await this.db.select().from(events).where(eq(events.id, eventId));
    if (!event) {
      throw new NotFoundException();
    }

    const visible =
      event.status !== "draft" ||
      currentUser?.isAdmin ||
      currentUser?.eventRoles.some((r) => r.eventId === eventId);

    // A draft event a caller can't see returns 404, not 403 — its
    // existence is itself information the caller isn't entitled to.
    if (!visible) {
      throw new NotFoundException();
    }

    return event;
  }

  // FR-EVT-03 — structural changes are constrained so they can't
  // retroactively invalidate submissions already accepted in good faith.
  async update(eventId: string, input: UpdateEventInput) {
    const [existing] = await this.db.select().from(events).where(eq(events.id, eventId));
    if (!existing) {
      throw new NotFoundException();
    }

    if (input.submissionCloseAt) {
      const newClose = new Date(input.submissionCloseAt);
      const [latest] = await this.db
        .select({ submittedAt: submissions.submittedAt })
        .from(submissions)
        .innerJoin(teams, eq(teams.id, submissions.teamId))
        .where(and(eq(teams.eventId, eventId), isNotNull(submissions.submittedAt)))
        .orderBy(desc(submissions.submittedAt))
        .limit(1);

      if (latest?.submittedAt && newClose < latest.submittedAt) {
        throw new ConflictException({
          error: {
            code: "CONFLICT",
            message:
              "submissionCloseAt cannot move earlier than the most recent accepted submission",
          },
        });
      }
    }

    const [updated] = await this.db
      .update(events)
      .set({
        ...withParsedDates(input),
        updatedAt: new Date(),
      } as Partial<typeof events.$inferInsert>)
      .where(eq(events.id, eventId))
      .returning();

    return updated;
  }

  async createTrack(eventId: string, input: CreateTrackInput) {
    const [event] = await this.db.select().from(events).where(eq(events.id, eventId));
    if (!event) {
      throw new NotFoundException();
    }

    const [track] = await this.db
      .insert(tracks)
      .values({ ...input, eventId })
      .returning();

    return track;
  }
}
