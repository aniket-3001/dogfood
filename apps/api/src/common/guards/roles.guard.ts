import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { CurrentUser, EventRole } from "@hackpulse/shared";
import { ROLES_KEY } from "../decorators/roles.decorator";

interface AuthenticatedRequest {
  user: CurrentUser | null;
  params: Record<string, string>;
}

/**
 * Enforces FR-ROLE-01/04/05: a route decorated with @Roles(...) may only be
 * called by a user holding one of those roles *for the event referenced by
 * the route's :eventId param*, or a global admin. Absence of a scope row is
 * a deny, never an implicit allow — there is no fallback path here that
 * grants access based on anything the client sent.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<EventRole[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    // No @Roles() decorator at all means the route is intentionally open
    // (still behind whatever AuthGuard requires) — not a bypass of this guard.
    if (!required || required.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = request.user;

    if (!user) {
      throw new ForbiddenException();
    }

    if (user.isAdmin) {
      return true;
    }

    const eventId = request.params.eventId;
    const hasRole = user.eventRoles.some(
      (r) => r.eventId === eventId && required.includes(r.role),
    );

    if (!hasRole) {
      throw new ForbiddenException();
    }

    return true;
  }
}
