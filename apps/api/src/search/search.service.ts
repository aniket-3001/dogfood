import { Inject, Injectable } from "@nestjs/common";
import { and, eq, ilike, inArray, ne, or } from "drizzle-orm";
import type { CurrentUser } from "@hackpulse/shared";
import { DB } from "../db/tokens";
import type { Database } from "../db/client";
import { events, submissions, teams, user } from "../db/schema";

const RESULTS_PER_KIND = 5;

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
  async search(query: string, currentUser: CurrentUser | null) {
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
    const eventResults = await this.db
      .select({ id: events.id, name: events.name, status: events.status })
      .from(events)
      .where(and(...eventConditions))
      .limit(RESULTS_PER_KIND);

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
      .limit(RESULTS_PER_KIND * 4);

    const submissionResults = submissionCandidates
      .filter((s) => {
        const isPrivileged = ownedEventIds.has(s.eventId);
        if (s.galleryVisibility === "hidden") return isPrivileged;
        if (s.galleryVisibility === "participants_only") return !!currentUser || isPrivileged;
        return true;
      })
      .slice(0, RESULTS_PER_KIND)
      .map(({ galleryVisibility: _galleryVisibility, ...rest }) => rest);

    // People — name only, matching the same "a name isn't sensitive"
    // posture already applied to team rosters and judge listings
    // elsewhere in this app. Whatever profile fields exist behind that
    // name are still gated by the profile's own visibility settings once
    // the caller actually opens it.
    const userResults = await this.db
      .select({ id: user.id, name: user.name })
      .from(user)
      .where(ilike(user.name, term))
      .limit(RESULTS_PER_KIND);

    return { events: eventResults, submissions: submissionResults, users: userResults };
  }
}
