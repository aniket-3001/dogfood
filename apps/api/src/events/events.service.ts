import type {
  CreateEventInput,
  CreateTrackInput,
  CurrentUser,
  EventStatus,
  UpdateEventInput,
} from "@hackpulse/shared";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  and,
  count,
  countDistinct,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  ne,
  or,
  sql,
} from "drizzle-orm";

import type { Database } from "../db/client";
import { eventRoles, events, prizes, submissions, teamMembers, teams, tracks } from "../db/schema";
import { DB } from "../db/tokens";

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

// Found live, discussed with the user: the stored `status` only genuinely
// gates two things (draft's public-visibility, results_published's results-
// visibility) — see FR-EVT-05 — so the three in-between values were just an
// organizer-picked label with nothing keeping it in sync with reality. This
// computes what the UI should actually show instead, fresh on every read,
// from the window timestamps rather than a value someone has to remember to
// update. draft/results_published/archived are real, manually-triggered
// states and pass through unchanged. The other three are derived by taking
// the latest phase reached, checked newest-first — this assumes the windows
// are sequential (registration ≤ submissions ≤ judging), which the new
// judgingOpenAt-vs-submissionCloseAt validation on create/update now
// guarantees going forward, and which every real seeded event already does.
export function computeDisplayStatus(event: {
  status: EventStatus;
  submissionOpenAt: Date;
  judgingOpenAt: Date;
}): EventStatus {
  if (
    event.status === "draft" ||
    event.status === "results_published" ||
    event.status === "archived"
  ) {
    return event.status;
  }
  const now = Date.now();
  if (now >= event.judgingOpenAt.getTime()) {
    return "judging";
  }
  if (now >= event.submissionOpenAt.getTime()) {
    return "submissions_open";
  }
  return "registration_open";
}

// FR-EVT-02 — judging shouldn't be able to start before submissions are
// done; discussed with the user after finding nothing enforced this
// ordering (the seed data always has it right, but only by convention).
function assertJudgingNotBeforeSubmissionClose(judgingOpenAt: Date, submissionCloseAt: Date) {
  if (judgingOpenAt < submissionCloseAt) {
    throw new BadRequestException({
      error: {
        code: "VALIDATION_ERROR",
        message: "judgingOpenAt cannot be before submissionCloseAt",
      },
    });
  }
}

@Injectable()
export class EventsService {
  constructor(@Inject(DB) private readonly db: Database) {}

  // FR-EVT-01 — creator becomes organizer, atomically with event creation.
  // Found live: this had no role check at all — any registered user could
  // create an event (and so become its organizer). Event-organizing is now
  // restricted to admins and users an admin has specifically authorized
  // (currentUser.canOrganizeEvents) — everyone else registers as a plain
  // participant by default, per the intended role model.
  async create(input: CreateEventInput, currentUser: CurrentUser) {
    if (!currentUser.isAdmin && !currentUser.canOrganizeEvents) {
      throw new ForbiddenException({
        error: {
          code: "NOT_AUTHORIZED_TO_ORGANIZE",
          message:
            "You don't have permission to create events. Ask an admin to grant you organizer access.",
        },
      });
    }
    assertJudgingNotBeforeSubmissionClose(
      new Date(input.judgingOpenAt),
      new Date(input.submissionCloseAt),
    );

    const ownerUserId = currentUser.id;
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

      return { ...event, displayStatus: computeDisplayStatus(event) };
    });
  }

  // FR-GAL-03 / FR-EVT — a draft event is visible only to a caller holding
  // a role on it (or a global admin); anything past draft is publicly
  // listed. Filtered in SQL, not fetched-then-discarded.
  // Cursor-paginated like every other list endpoint (API-DESIGN.md §1) —
  // {items, nextCursor}, not a bare array. Found inconsistent (a bare
  // array) by the frontend's first real fetch against it, which is exactly
  // the kind of contract mismatch a live integration catches that a
  // type-level check on either side alone wouldn't.
  async list(
    currentUser: CurrentUser | null,
    opts: {
      cursor?: string;
      limit?: number;
      phase?: "active" | "past" | "mine";
      search?: string;
    } = {},
  ) {
    const limit = Math.min(Math.max(opts.limit ?? 20, 1), 100);

    // "mine" has no meaning for an anonymous caller — matches the same
    // posture as every other /mine-style endpoint in this app (empty,
    // not an error).
    if (opts.phase === "mine" && !currentUser) {
      return { items: [], nextCursor: null };
    }

    const conditions = [];
    // isAdmin no longer exempts this filter — an admin sees other
    // organizers' drafts in this list only if they actually hold a role on
    // that specific event, exactly like anyone else. ownedEventIds already
    // comes from currentUser.eventRoles regardless of admin status, so this
    // is the same filter for every signed-in user, admin or not.
    {
      const ownedEventIds = currentUser?.eventRoles.map((r) => r.eventId) ?? [];
      conditions.push(
        ownedEventIds.length > 0
          ? or(ne(events.status, "draft"), inArray(events.id, ownedEventIds))!
          : ne(events.status, "draft"),
      );
    }
    // Homepage active/past split — "active" means submissions aren't done
    // yet, with a 24h grace window past the deadline so an event doesn't
    // vanish from the front page the instant it closes (a participant
    // mid-demo or an organizer double-checking the gallery right after
    // close would otherwise lose the page they were just looking at).
    if (opts.phase === "active") {
      conditions.push(sql`${events.submissionCloseAt} + interval '24 hours' > now()`);
    } else if (opts.phase === "past") {
      conditions.push(sql`${events.submissionCloseAt} + interval '24 hours' <= now()`);
    } else if (opts.phase === "mine" && currentUser) {
      // "Mine" = organizer or judge (eventRoles) OR a team member on the
      // event (teamMembers carries no role of its own — a participant's
      // only trace of standing on an event is their team membership).
      const roleEventIds = currentUser.eventRoles.map((r) => r.eventId);
      const teamEventRows = await this.db
        .select({ eventId: teams.eventId })
        .from(teamMembers)
        .innerJoin(teams, eq(teams.id, teamMembers.teamId))
        .where(eq(teamMembers.userId, currentUser.id));
      const allIds = [...new Set([...roleEventIds, ...teamEventRows.map((r) => r.eventId)])];
      conditions.push(allIds.length > 0 ? inArray(events.id, allIds) : sql`false`);
    }
    if (opts.search) {
      const term = `%${opts.search}%`;
      conditions.push(or(ilike(events.name, term), ilike(events.description, term))!);
    }
    if (opts.cursor) {
      const [createdAt, id] = Buffer.from(opts.cursor, "base64url").toString("utf8").split("|");
      if (createdAt && id) {
        conditions.push(
          sql`(${events.createdAt}, ${events.id}) < (${createdAt}::timestamptz, ${id})`,
        );
      }
    }

    const rows = await this.db
      .select()
      .from(events)
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(events.createdAt), desc(events.id))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit);
    const last = items.at(-1);
    const nextCursor =
      hasMore && last
        ? Buffer.from(`${last.createdAt.toISOString()}|${last.id}`, "utf8").toString("base64url")
        : null;

    // Homepage summary badges (submission count, top prize names) —
    // batched over the page's event ids rather than a correlated
    // subquery per row, same "aggregate in process" posture the judging
    // progress dashboard already uses at this data scale.
    const eventIds = items.map((e) => e.id);
    const [submissionCountRows, prizeRows] = eventIds.length
      ? await Promise.all([
          this.db
            .select({ eventId: teams.eventId, value: count() })
            .from(submissions)
            .innerJoin(teams, eq(teams.id, submissions.teamId))
            .where(and(inArray(teams.eventId, eventIds), eq(submissions.status, "submitted")))
            .groupBy(teams.eventId),
          this.db
            .select({ eventId: prizes.eventId, name: prizes.name })
            .from(prizes)
            .where(inArray(prizes.eventId, eventIds)),
        ])
      : [[], []];

    const submissionCountByEvent = new Map(submissionCountRows.map((r) => [r.eventId, r.value]));
    const prizeNamesByEvent = new Map<string, string[]>();
    for (const p of prizeRows) {
      const list = prizeNamesByEvent.get(p.eventId) ?? [];
      if (list.length < 2) {
        list.push(p.name);
      }
      prizeNamesByEvent.set(p.eventId, list);
    }

    const itemsWithSummary = items.map((e) => ({
      ...e,
      displayStatus: computeDisplayStatus(e),
      submissionCount: submissionCountByEvent.get(e.id) ?? 0,
      prizeNames: prizeNamesByEvent.get(e.id) ?? [],
    }));

    return { items: itemsWithSummary, nextCursor };
  }

  // Backs the homepage's real-data stat block — deliberately public and
  // deliberately just aggregate counts, nothing that could leak anything
  // about a specific event, submission, or user. Draft events are
  // excluded from every count for the same reason the public event list
  // excludes them: an organizer's not-yet-announced event isn't
  // "instance activity" a visitor should see evidence of. Every count
  // here is instance-wide — every event regardless of phase, active or
  // archived, not just the currently-active ones — since a completed
  // hackathon's history is exactly the kind of evidence a prospective
  // organizer or judge is looking for.
  async getInstanceStats() {
    const [
      [{ value: eventCount }],
      [{ value: submissionCount }],
      [{ value: judgeCount }],
      [{ value: teamCount }],
      [{ value: participantCount }],
    ] = await Promise.all([
      this.db.select({ value: count() }).from(events).where(ne(events.status, "draft")),
      this.db
        .select({ value: count() })
        .from(submissions)
        .innerJoin(teams, eq(teams.id, submissions.teamId))
        .innerJoin(events, eq(events.id, teams.eventId))
        .where(and(eq(submissions.status, "submitted"), ne(events.status, "draft"))),
      this.db
        .select({ value: countDistinct(eventRoles.userId) })
        .from(eventRoles)
        .innerJoin(events, eq(events.id, eventRoles.eventId))
        .where(and(eq(eventRoles.role, "judge"), ne(events.status, "draft"))),
      this.db
        .select({ value: count() })
        .from(teams)
        .innerJoin(events, eq(events.id, teams.eventId))
        .where(ne(events.status, "draft")),
      this.db
        .select({ value: countDistinct(teamMembers.userId) })
        .from(teamMembers)
        .innerJoin(teams, eq(teams.id, teamMembers.teamId))
        .innerJoin(events, eq(events.id, teams.eventId))
        .where(ne(events.status, "draft")),
    ]);
    return { eventCount, submissionCount, judgeCount, teamCount, participantCount };
  }

  async findOne(eventId: string, currentUser: CurrentUser | null) {
    const [event] = await this.db.select().from(events).where(eq(events.id, eventId));
    if (!event) {
      throw new NotFoundException();
    }

    // Not isEventOrganizer here on purpose — a judge holds a role on this
    // event too and should be able to see its own draft, not just its
    // organizer. isAdmin no longer bypasses this either way.
    const visible =
      event.status !== "draft" || currentUser?.eventRoles.some((r) => r.eventId === eventId);

    // A draft event a caller can't see returns 404, not 403 — its
    // existence is itself information the caller isn't entitled to.
    if (!visible) {
      throw new NotFoundException();
    }

    return { ...event, displayStatus: computeDisplayStatus(event) };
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

    // Validated against the resulting state, not just the input in
    // isolation — an update might only touch one of the two fields, so
    // whichever wasn't supplied falls back to its existing stored value.
    assertJudgingNotBeforeSubmissionClose(
      input.judgingOpenAt ? new Date(input.judgingOpenAt) : existing.judgingOpenAt,
      input.submissionCloseAt ? new Date(input.submissionCloseAt) : existing.submissionCloseAt,
    );

    const [updated] = await this.db
      .update(events)
      .set({
        ...withParsedDates(input),
        updatedAt: new Date(),
      } as Partial<typeof events.$inferInsert>)
      .where(eq(events.id, eventId))
      .returning();

    return { ...updated, displayStatus: computeDisplayStatus(updated) };
  }

  // Public — a participant needs to see track options before choosing one
  // when creating a submission, same as they'd see the gallery.
  async listTracks(eventId: string) {
    return this.db.select().from(tracks).where(eq(tracks.eventId, eventId));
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

  // Deleting a track cascades to its submissions, prizes, and rubrics
  // (FK onDelete: cascade) — too destructive to allow once anyone has
  // actually submitted into it, so that case is blocked outright rather
  // than left to silently wipe data.
  async deleteTrack(eventId: string, trackId: string) {
    const [track] = await this.db
      .select()
      .from(tracks)
      .where(and(eq(tracks.id, trackId), eq(tracks.eventId, eventId)));
    if (!track) {
      throw new NotFoundException();
    }

    const [submission] = await this.db
      .select({ id: submissions.id })
      .from(submissions)
      .where(eq(submissions.trackId, trackId))
      .limit(1);
    if (submission) {
      throw new ConflictException({
        error: {
          code: "CONFLICT",
          message: "This track has submissions in it and can't be deleted",
        },
      });
    }

    await this.db.delete(tracks).where(eq(tracks.id, trackId));
  }
}
