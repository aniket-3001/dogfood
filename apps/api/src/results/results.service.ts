import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { eq } from "drizzle-orm";
import type { CurrentUser } from "@hackpulse/shared";
import { DB } from "../db/tokens";
import type { Database } from "../db/client";
import { events, rubrics, tracks } from "../db/schema";
import { NormalizationService } from "../judging/normalization.service";
import { PairwiseService } from "../judging/pairwise/pairwise.service";
import { VotingService } from "../voting/voting.service";
import { AuditService } from "../audit/audit.service";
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

  private isOrganizerOrAdmin(user: CurrentUser | null, eventId: string): boolean {
    if (!user) return false;
    if (user.isAdmin) return true;
    return user.eventRoles.some((r) => r.eventId === eventId && r.role === "organizer");
  }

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
  async getResults(eventId: string, currentUser: CurrentUser | null) {
    const [event] = await this.db.select().from(events).where(eq(events.id, eventId));
    if (!event) {
      throw new NotFoundException();
    }
    if (event.status !== "results_published" && !this.isOrganizerOrAdmin(currentUser, eventId)) {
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
