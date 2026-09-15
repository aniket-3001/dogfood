import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import type { CurrentUser } from "@hackpulse/shared";
import { DB } from "../db/tokens";
import type { Database } from "../db/client";
import { events, submissions, teams } from "../db/schema";
import { decodeCursor, encodeCursor } from "./cursor";

export interface GalleryQuery {
  search?: string;
  track?: string;
  tag?: string;
  cursor?: string;
  limit?: number;
}

@Injectable()
export class GalleryService {
  constructor(@Inject(DB) private readonly db: Database) {}

  // FR-GAL-01/02/03
  async list(eventId: string, query: GalleryQuery, currentUser: CurrentUser | null) {
    const [event] = await this.db.select().from(events).where(eq(events.id, eventId));
    if (!event) {
      throw new NotFoundException();
    }

    const isPrivileged =
      !!currentUser &&
      (currentUser.isAdmin ||
        currentUser.eventRoles.some((r) => r.eventId === eventId && r.role === "organizer"));

    if (event.galleryVisibility === "hidden" && !isPrivileged) {
      throw new ForbiddenException();
    }
    if (event.galleryVisibility === "participants_only" && !currentUser && !isPrivileged) {
      throw new ForbiddenException();
    }

    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const cursor = decodeCursor(query.cursor);

    const conditions = [eq(teams.eventId, eventId), eq(submissions.status, "submitted")];

    if (query.track) {
      conditions.push(eq(submissions.trackId, query.track));
    }
    if (query.search) {
      const term = `%${query.search}%`;
      conditions.push(
        or(
          ilike(submissions.name, term),
          ilike(submissions.tagline, term),
          ilike(submissions.description, term),
        )!,
      );
    }
    if (query.tag) {
      conditions.push(sql`${submissions.techTags} @> ${JSON.stringify([query.tag])}::jsonb`);
    }
    if (cursor) {
      conditions.push(
        sql`(${submissions.updatedAt}, ${submissions.id}) < (${cursor.updatedAt}::timestamptz, ${cursor.id})`,
      );
    }

    const rows = await this.db
      .select({ submission: submissions })
      .from(submissions)
      .innerJoin(teams, eq(teams.id, submissions.teamId))
      .where(and(...conditions))
      .orderBy(desc(submissions.updatedAt), desc(submissions.id))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    // Found live alongside the same leak on GET /submissions/:id:
    // contentHash is an internal duplicate-detection fingerprint
    // (findDuplicates(), organizer-only) that has no reason to reach a
    // gallery viewer. This listing is inherently the public-facing view —
    // an organizer auditing duplicates uses the dedicated report, not
    // this endpoint — so it's stripped unconditionally here rather than
    // branching on privilege the way the single-submission GET does.
    const items = rows.slice(0, limit).map(({ submission: { contentHash: _contentHash, ...rest } }) => rest);
    const last = rows.slice(0, limit).at(-1)?.submission;

    return {
      items,
      nextCursor:
        hasMore && last ? encodeCursor({ updatedAt: last.updatedAt.toISOString(), id: last.id }) : null,
    };
  }

  // FR-WIDGET-01 — an embed has no viewer identity to check, so it only
  // ever renders for a fully public ("open") gallery, never
  // "participants_only" (there's no participant to authenticate as an
  // anonymous iframe embed) or "hidden".
  async listForWidget(eventId: string, opts: { track?: string; limit: number }) {
    const [event] = await this.db.select().from(events).where(eq(events.id, eventId));
    if (!event) {
      throw new NotFoundException();
    }
    if (event.galleryVisibility !== "open") {
      throw new ForbiddenException();
    }

    const limit = Math.min(Math.max(opts.limit, 1), 24);
    const conditions = [eq(teams.eventId, eventId), eq(submissions.status, "submitted")];
    if (opts.track) {
      conditions.push(eq(submissions.trackId, opts.track));
    }

    const rows = await this.db
      .select({ submission: submissions })
      .from(submissions)
      .innerJoin(teams, eq(teams.id, submissions.teamId))
      .where(and(...conditions))
      .orderBy(desc(submissions.updatedAt))
      .limit(limit);

    return { items: rows.map((r) => r.submission), eventName: event.name };
  }
}
