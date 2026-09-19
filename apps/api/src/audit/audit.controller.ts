import type { CurrentUser as CurrentUserType } from "@hackpulse/shared";
import { Controller, ForbiddenException, Get, Param, Query } from "@nestjs/common";

import { CurrentUser } from "../auth/current-user.decorator";
import { isEventOrganizer } from "../common/auth/is-event-organizer";
import { Public } from "../common/decorators/public.decorator";
import { AuditService } from "./audit.service";

@Controller("events/:eventId/audit-log")
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  // Deliberately not @Roles("organizer") — unlike every other per-event
  // check in this app, admin DOES get a bypass here, but only for this
  // read. An admin can't organize (or otherwise touch) an event they don't
  // run, but reading its audit log is exactly the oversight capability an
  // instance admin needs to investigate a dispute or abuse report without
  // being handed full organizer control over someone else's event.
  @Get()
  list(
    @Param("eventId") eventId: string,
    @Query("since") since: string | undefined,
    @Query("action") action: string | undefined,
    @Query("cursor") cursor: string | undefined,
    @Query("limit") limit: string | undefined,
    @CurrentUser() user: CurrentUserType,
  ) {
    if (!isEventOrganizer(user, eventId) && !user.isAdmin) {
      throw new ForbiddenException();
    }
    return this.audit.list(eventId, {
      since: since ? new Date(since) : undefined,
      action,
      cursor,
      limit: limit ? Number(limit) : undefined,
    });
  }

  // Public by design (matches the certificate verify pattern at
  // GET /verify/judge-record/:id): the entire point of a hash-chained
  // audit log is that its integrity can be checked independently, without
  // trusting the server's say-so — an organizer-only gate would let an
  // organizer who tampered with their own event simply never reveal that
  // the check fails. verifyChain()'s response carries no row content or
  // actor PII, only valid/brokenAt/reason — safe to expose. Found live:
  // this was still gated to organizer despite README.md and
  // THREAT-MODEL.md both documenting it as public.
  @Get("verify")
  @Public()
  verify(@Param("eventId") eventId: string) {
    return this.audit.verifyChain(eventId);
  }
}

// The GLOBAL partition — site-wide actions with no event of their own
// (auth, admin capability grants). No per-event organizer has any claim
// to see instance-wide auth events, so this is admin-only, not the
// organizer-or-admin posture the per-event routes above use. Separate
// controller since AuditController's route is fixed to events/:eventId/...
// and "global" isn't an eventId.
@Controller("audit-log/global")
export class AuditGlobalController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  list(
    @Query("since") since: string | undefined,
    @Query("action") action: string | undefined,
    @Query("cursor") cursor: string | undefined,
    @Query("limit") limit: string | undefined,
    @CurrentUser() user: CurrentUserType,
  ) {
    if (!user.isAdmin) {
      throw new ForbiddenException();
    }
    return this.audit.list(null, {
      since: since ? new Date(since) : undefined,
      action,
      cursor,
      limit: limit ? Number(limit) : undefined,
    });
  }

  // Not @Public() like the per-event verify — the GLOBAL partition's
  // existence and activity level (entriesChecked) is itself information
  // about the whole instance, not any one organizer's event, so this
  // stays admin-only rather than world-readable.
  @Get("verify")
  verify(@CurrentUser() user: CurrentUserType) {
    if (!user.isAdmin) {
      throw new ForbiddenException();
    }
    return this.audit.verifyChain(null);
  }
}
