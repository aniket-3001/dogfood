import type { CurrentUser } from "@hackpulse/shared";
import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { eq } from "drizzle-orm";

import { AuditService } from "../audit/audit.service";
import { isEventOrganizer } from "../common/auth/is-event-organizer";
import type { Database } from "../db/client";
import { events, rubrics, tracks } from "../db/schema";
import { DB } from "../db/tokens";
import { NormalizationService } from "../judging/normalization.service";
import { PairwiseService } from "../judging/pairwise/pairwise.service";
import { VotingService } from "../voting/voting.service";
import { WebhooksService } from "../webhooks/webhooks.service";

@Injectable()
export class ResultsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly normalization: NormalizationService,
    private readonly pairwise: PairwiseService,
    private readonly voting: VotingService,
    private readonly audit: AuditService,
    private readonly webhooks: WebhooksService,
  ) {}

  private async assemble(eventId: string) {
    const eventRubrics = await this.db.select().from(rubrics).where(eq(rubrics.eventId, eventId));
    const rubricResults = await Promise.all(
      eventRubrics.map(async (r) => ({
        rubricId: r.id,
        rubricName: r.name,
        trackId: r.trackId,
        rankings: await this.normalization.getResults(r.id),
      })),
    );

    // FR-PAIR — a track using pairwise mode has no rubric at all, so its
    // standings live here instead, keyed by track rather than rubric.
    const eventTracks = await this.db.select().from(tracks).where(eq(tracks.eventId, eventId));
    const pairwiseResults = await Promise.all(
      eventTracks.map(async (t) => ({
        trackId: t.id,
        trackName: t.name,
        rankings: await this.pairwise.getRankings(eventId, t.id),
      })),
    );

    const voteTally = await this.voting.getTally(eventId, true);
    return { rubricResults, pairwiseResults, voteTally };
  }

  // FR-RESULT-01/02 — hidden from everyone but organizers until published.
  // FR-RESULT-01 specifically says "organizers/admins" (not just this
  // event's organizer) — same oversight posture as the audit log's
  // FR-ABUSE-05 wording: admin gets a read-only exception here too, same
  // as AuditController's, additive to (not a replacement for)
  // isEventOrganizer.
  async getResults(eventId: string, currentUser: CurrentUser | null) {
    const [event] = await this.db.select().from(events).where(eq(events.id, eventId));
    if (!event) {
      throw new NotFoundException();
    }
    if (
      event.status !== "results_published" &&
      !isEventOrganizer(currentUser, eventId) &&
      !currentUser?.isAdmin
    ) {
      throw new ForbiddenException();
    }
    return this.assemble(eventId);
  }

  async getPreview(eventId: string) {
    const [event] = await this.db.select().from(events).where(eq(events.id, eventId));
    if (!event) {
      throw new NotFoundException();
    }
    return this.assemble(eventId);
  }

  async publish(eventId: string, currentUser: CurrentUser) {
    const [event] = await this.db.select().from(events).where(eq(events.id, eventId));
    if (!event) {
      throw new NotFoundException();
    }

    const [updated] = await this.db
      .update(events)
      .set({
        status: "results_published",
        resultsPublishAt: event.resultsPublishAt ?? new Date(),
        updatedAt: new Date(),
      })
      .where(eq(events.id, eventId))
      .returning();

    await this.audit.log({
      eventId,
      actorUserId: currentUser.id,
      action: "results.publish",
      resourceType: "event",
      resourceId: eventId,
      metadata: {},
    });

    await this.webhooks.trigger(eventId, "results.published", {
      eventId,
      resultsPublishAt: updated.resultsPublishAt,
    });

    return updated;
  }
}
