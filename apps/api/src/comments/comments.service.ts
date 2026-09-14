import { ForbiddenException, HttpException, HttpStatus, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, eq, isNull } from "drizzle-orm";
import type { CreateCommentInput, CurrentUser } from "@hackpulse/shared";
import { DB } from "../db/tokens";
import type { Database } from "../db/client";
import { comments, events, submissions, teams } from "../db/schema";
import { RateLimiterService } from "../common/rate-limiter.service";

@Injectable()
export class CommentsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly rateLimiter: RateLimiterService,
  ) {}

  private async loadSubmissionWithEvent(submissionId: string) {
    const [row] = await this.db
      .select({ submission: submissions, event: events })
      .from(submissions)
      .innerJoin(teams, eq(teams.id, submissions.teamId))
      .innerJoin(events, eq(events.id, teams.eventId))
      .where(eq(submissions.id, submissionId));
    if (!row) {
      throw new NotFoundException();
    }
    return row;
  }

  // FR-COMMENT-01 — any authenticated user may comment on a submitted,
  // visible project. FR-ABUSE-01 — rate limited per author.
  async create(submissionId: string, input: CreateCommentInput, currentUser: CurrentUser) {
    const { submission, event } = await this.loadSubmissionWithEvent(submissionId);
    if (submission.status !== "submitted" || event.galleryVisibility === "hidden") {
      throw new NotFoundException();
    }

    if (!this.rateLimiter.consume("comment", currentUser.id, 60_000, 10)) {
      // 429, not 403 — matches voting.service.ts's rate-limit response.
      // Found live: this used ForbiddenException (403), which a client
      // correctly checking for 429 to drive retry/backoff would instead
      // read as a permissions error.
      throw new HttpException(
        { error: { code: "RATE_LIMITED", message: "Too many comments — slow down" } },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const [comment] = await this.db
      .insert(comments)
      .values({
        submissionId,
        authorLabel: currentUser.name,
        authorUserId: currentUser.id,
        body: input.body,
      })
      .returning();

    return comment;
  }

  async list(submissionId: string) {
    return this.db
      .select()
      .from(comments)
      .where(and(eq(comments.submissionId, submissionId), isNull(comments.hiddenAt)));
  }

  // FR-COMMENT-02 — author or organizer/admin; soft delete, audit-preserving.
  async remove(commentId: string, currentUser: CurrentUser) {
    const [comment] = await this.db.select().from(comments).where(eq(comments.id, commentId));
    if (!comment) {
      throw new NotFoundException();
    }

    const { event } = await this.loadSubmissionWithEvent(comment.submissionId);
    const isOrganizerOrAdmin =
      currentUser.isAdmin ||
      currentUser.eventRoles.some((r) => r.eventId === event.id && r.role === "organizer");

    if (comment.authorUserId !== currentUser.id && !isOrganizerOrAdmin) {
      throw new ForbiddenException();
    }

    await this.db
      .update(comments)
      .set({ hiddenAt: new Date(), hiddenByUserId: currentUser.id })
      .where(eq(comments.id, commentId));
  }
}
