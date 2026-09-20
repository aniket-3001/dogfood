import type { CurrentUser } from "@hackpulse/shared";
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";

import { isEventOrganizer } from "../../common/auth/is-event-organizer";
import { JudgeTrackScopeService } from "../../common/judge-track-scope.service";

interface RequestLike {
  user: CurrentUser | null;
  params: Record<string, string>;
  query: Record<string, unknown>;
  body: Record<string, unknown> | undefined;
}

/**
 * FR-ROLE-02/03/05, ARCHITECTURE.md §6 — for judge-role routes keyed by
 * :eventId plus a trackId that isn't itself part of an owned resource
 * AssignmentOwnershipGuard could resolve (pairwise's next/compare, which
 * act on a track directly rather than an :assignmentId): resolves the
 * caller's actual judge_track_scopes row for this specific track before
 * the handler runs. Same posture as every other isolation check in this
 * app — absence of a scope row is a deny, not an empty result — and the
 * same organizer-bypass rule as AssignmentOwnershipGuard (an organizer of
 * *this* event always passes; isAdmin alone does not, see
 * is-event-organizer.ts).
 *
 * Found live: ARCHITECTURE.md already described a "TrackScopeGuard" doing
 * exactly this, but no such class existed anywhere in the codebase — the
 * actual check lived as an imperative call inside PairwiseService
 * (assertJudgeScoped), easy to forget on a future new route since nothing
 * enforced it was ever called. This is that guard, for real, matching the
 * declarative pattern every other route in this app already uses
 * (RolesGuard, AssignmentOwnershipGuard) instead of "remember to call this
 * helper" service-level discipline.
 *
 * trackId is read from params, then query, then body, whichever the route
 * actually carries it in — guards run before validation pipes, so a POST
 * body is read here in its raw, not-yet-Zod-validated shape; that's fine,
 * this only needs the string value.
 */
@Injectable()
export class TrackScopeGuard implements CanActivate {
  constructor(private readonly judgeTrackScope: JudgeTrackScopeService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestLike>();
    const user = request.user;
    if (!user) {
      throw new UnauthorizedException();
    }

    const eventId = request.params.eventId;
    const trackId =
      request.params.trackId ??
      (request.query?.trackId as string | undefined) ??
      (request.body?.trackId as string | undefined);
    if (!trackId) {
      throw new ForbiddenException();
    }

    if (isEventOrganizer(user, eventId)) {
      return true;
    }

    const scoped = await this.judgeTrackScope.isScoped(eventId, user.id, trackId);
    if (!scoped) {
      throw new ForbiddenException();
    }
    return true;
  }
}
