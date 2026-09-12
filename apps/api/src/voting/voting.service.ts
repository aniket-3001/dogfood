import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { and, eq, ne, sql } from "drizzle-orm";
import type { CastVoteInput, CurrentUser } from "@hackpulse/shared";
import { DB } from "../db/tokens";
import type { Database } from "../db/client";
import { events, submissions, teams, votes } from "../db/schema";
import { RateLimiterService } from "../common/rate-limiter.service";
import { AuditService } from "../audit/audit.service";
import { seededShuffle } from "./seeded-shuffle";

// FR-VOTE-02 — "casting n votes costs the square root of n in influence."
// A fixed per-voter, per-event budget of influence; the classic quadratic
// property (doubling votes on one project costs much more than linear)
// falls out of summing sqrt(n) across submissions against this budget.
const QUADRATIC_BUDGET = 10;

export interface VoterIdentity {
  voterId: string;
  isAuthenticated: boolean;
}

@Injectable()
export class VotingService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly rateLimiter: RateLimiterService,
    private readonly audit: AuditService,
  ) {}

  resolveVoter(currentUser: CurrentUser | null, voterToken: string | undefined): VoterIdentity {
    if (currentUser) {
      return { voterId: `user:${currentUser.id}`, isAuthenticated: true };
    }
    if (voterToken) {
      return { voterId: `anon:${voterToken}`, isAuthenticated: false };
    }
    throw new BadRequestException({
      error: {
        code: "VALIDATION_ERROR",
        message: "Anonymous voting requires an X-Voter-Token header (client-generated, persisted)",
      },
    });
  }

  // FR-VOTE-03 — deterministic-per-voter randomized order.
  async getBallot(eventId: string, voter: VoterIdentity) {
    const rows = await this.db
      .select({ submission: submissions })
      .from(submissions)
      .innerJoin(teams, eq(teams.id, submissions.teamId))
      .where(and(eq(teams.eventId, eventId), eq(submissions.status, "submitted")));

    const list = rows.map((r) => r.submission);
    return seededShuffle(list, `${eventId}|${voter.voterId}`);
  }

  async castVote(
    eventId: string,
    input: CastVoteInput,
    voter: VoterIdentity,
    ipHash: string,
  ) {
    if (!this.rateLimiter.consume("vote", voter.voterId, 60_000, 20)) {
      throw new HttpException(
        { error: { code: "RATE_LIMITED", message: "Too many votes cast — slow down" } },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const [event] = await this.db.select().from(events).where(eq(events.id, eventId));
    if (!event) {
      throw new NotFoundException();
    }
    if (event.votingMode === "disabled") {
      throw new ForbiddenException({
        error: { code: "FORBIDDEN", message: "Voting is not enabled for this event" },
      });
    }
    if (event.votingAccess === "authenticated" && !voter.isAuthenticated) {
      throw new ForbiddenException({
        error: { code: "FORBIDDEN", message: "This event requires an account to vote" },
      });
    }

    const [submission] = await this.db
      .select()
      .from(submissions)
      .where(eq(submissions.id, input.submissionId));
    if (!submission || submission.status !== "submitted") {
      throw new NotFoundException();
    }

    let votesCast = 1;
    let cost = 1;

    if (event.votingMode === "single_vote") {
      if (input.votes !== 1) {
        throw new BadRequestException({
          error: { code: "VALIDATION_ERROR", message: "This event allows exactly one vote per submission" },
        });
      }
    } else {
      votesCast = input.votes;
      cost = Math.sqrt(votesCast);

      const [{ spent }] = await this.db
        .select({ spent: sql<string>`coalesce(sum(${votes.costPaid}), 0)` })
        .from(votes)
        .where(
          and(
            eq(votes.eventId, eventId),
            eq(votes.voterId, voter.voterId),
            ne(votes.submissionId, input.submissionId),
          ),
        );

      const remaining = QUADRATIC_BUDGET - Number(spent);
      if (cost > remaining) {
        throw new ConflictException({
          error: {
            code: "CONFLICT",
            message: `Not enough voice credits left (${remaining.toFixed(2)} remaining, this costs ${cost.toFixed(2)})`,
          },
        });
      }
    }

    const [row] = await this.db
      .insert(votes)
      .values({
        eventId,
        submissionId: input.submissionId,
        voterId: voter.voterId,
        votesCast,
        costPaid: cost.toString(),
        ipHash,
      })
      .onConflictDoUpdate({
        target: [votes.eventId, votes.submissionId, votes.voterId],
        set: { votesCast, costPaid: cost.toString() },
      })
      .returning();

    await this.audit.log({
      eventId,
      actorUserId: voter.isAuthenticated ? voter.voterId.slice("user:".length) : null,
      action: "vote.cast",
      resourceType: "submission",
      resourceId: input.submissionId,
      metadata: { votesCast, cost, voterId: voter.voterId },
    });

    return row;
  }

  // FR-RESULT-02 — hidden from everyone but organizers until published.
  async getTally(eventId: string, isPrivileged: boolean) {
    const [event] = await this.db.select().from(events).where(eq(events.id, eventId));
    if (!event) {
      throw new NotFoundException();
    }
    if (event.status !== "results_published" && !isPrivileged) {
      throw new ForbiddenException();
    }

    const rows = await this.db
      .select({
        submissionId: votes.submissionId,
        totalVotes: sql<string>`sum(${votes.votesCast})`,
        voterCount: sql<string>`count(distinct ${votes.voterId})`,
      })
      .from(votes)
      .where(eq(votes.eventId, eventId))
      .groupBy(votes.submissionId);

    return rows.map((r) => ({
      submissionId: r.submissionId,
      totalVotes: Number(r.totalVotes),
      voterCount: Number(r.voterCount),
    }));
  }
}
