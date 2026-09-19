import { Inject, Injectable } from "@nestjs/common";
import { and, eq, ilike, inArray, ne, or } from "drizzle-orm";
import type { CurrentUser } from "@hackpulse/shared";
import { DB } from "../db/tokens";
import type { Database } from "../db/client";
import { events, submissions, teams, user } from "../db/schema";

const DEFAULT_RESULTS_PER_KIND = 5;
const MAX_RESULTS_PER_KIND = 50;

@Injectable()
export class SearchService {
  constructor(@Inject(DB) private readonly db: Database) {}

  // A single quick-find across the three kinds of thing this app actually
  // has to look up by name: events, projects, and people. Deliberately
  // excludes anything judge/organizer-only (scores, audit log, raw
  // assignments) — those aren't things "search" should surface, and the
  // dedicated pages for them already have their own access control.
  // Reuses each domain's own existing visibility rule rather than
  // inventing a new one here, so a result never appears in search that
  // the same caller couldn't already reach directly.
  async search(query: string, currentUser: CurrentUser | null, requestedLimit?: number) {
    const limit = Math.min(Math.max(requestedLimit ?? DEFAULT_RESULTS_PER_KIND, 1), MAX_RESULTS_PER_KIND);
    const term = `%${query}%`;
    const ownedEventIds = new Set(
      currentUser?.eventRoles.filter((r) => r.role === "organizer").map((r) => r.eventId) ?? [],
    );

    // Events — same visibility rule as EventsService.list: non-draft, or
    // any status if the caller organizes it. isAdmin no longer exempts
    // this — same posture as EventsService.list.
    const eventConditions = [or(ilike(events.name, term), ilike(events.description, term))!];
    {
      const roleEventIds = [...ownedEventIds];
      eventConditions.push(
        roleEventIds.length > 0
          ? or(ne(events.status, "draft"), inArray(events.id, roleEventIds))!
          : ne(events.status, "draft"),
      );
    }
    // Ordered and over-fetched by one so "more exist than fit in the
    // dropdown" is a known fact (hasMore), not silent data loss — without
    // an ORDER BY, which 5 of e.g. 10 matches came back was whatever
    // Postgres felt like today, not a stable or meaningful subset.
    const eventRows = await this.db
      .select({ id: events.id, name: events.name, status: events.status })
      .from(events)
      .where(and(...eventConditions))
      .orderBy(events.name)
      .limit(limit + 1);
    const eventResults = eventRows.slice(0, limit);
    const eventsHasMore = eventRows.length > limit;

    // Submissions — must be submitted, and visible per the same
    // gallery-visibility rule GalleryService.list enforces (hidden: only
    // that event's organizer/admin; participants_only: any signed-in
    // caller or that event's organizer/admin; open: everyone). Overfetch
    // and filter in process rather than a per-row correlated subquery —
    // same posture as the homepage's submission-count aggregation.
    const submissionCandidates = await this.db
      .select({
        id: submissions.id,
        name: submissions.name,
        tagline: submissions.tagline,
        eventId: teams.eventId,
        eventName: events.name,
        galleryVisibility: events.galleryVisibility,
      })
      .from(submissions)
      .innerJoin(teams, eq(teams.id, submissions.teamId))
      .innerJoin(events, eq(events.id, teams.eventId))
      .where(
        and(
          eq(submissions.status, "submitted"),
          or(ilike(submissions.name, term), ilike(submissions.tagline, term), ilike(submissions.description, term))!,
        ),
      )
      .orderBy(submissions.name)
      .limit(limit * 4);

    const visibleSubmissions = submissionCandidates.filter((s) => {
      const isPrivileged = ownedEventIds.has(s.eventId);
      if (s.galleryVisibility === "hidden") return isPrivileged;
      if (s.galleryVisibility === "participants_only") return !!currentUser || isPrivileged;
      return true;
    });
    const submissionResults = visibleSubmissions
      .slice(0, limit)
      .map(({ galleryVisibility: _galleryVisibility, ...rest }) => rest);
    // Best-effort: true whenever the overfetched, filtered set already
    // exceeds the cap. Can under-report if visible matches exist past the
    // limit * 4 candidates fetched — same boundary the
    // overfetch itself already accepts.
    const submissionsHasMore = visibleSubmissions.length > limit;

    // People — name or email. Matching email too (not just name) is what
    // makes finding someone by the identifier you actually have for them
    // (an invite, an @-handle) work, not just a lucky substring of their
    // display name. Safe to include now that this block is signed-in only
    // (below): an anonymous caller can no longer use this to enumerate the
    // instance's emails, which is exactly why it's gated at all. Whatever
    // profile fields exist beyond name/email are still gated by the
    // profile's own visibility settings once the caller opens it. Unlike
    // events/submissions, there's no per-row visibility rule to reuse here
    // — every user matches or doesn't.
    let userResults: { id: string; name: string }[] = [];
    let usersHasMore = false;
    if (currentUser) {
      const userRows = await this.db
        .select({ id: user.id, name: user.name })
        .from(user)
        .where(or(ilike(user.name, term), ilike(user.email, term)))
        .orderBy(user.name)
        .limit(limit + 1);
      userResults = userRows.slice(0, limit);
      usersHasMore = userRows.length > limit;
    }

    return {
      events: eventResults,
      eventsHasMore,
      submissions: submissionResults,
      submissionsHasMore,
      users: userResults,
      usersHasMore,
    };
  }
}
