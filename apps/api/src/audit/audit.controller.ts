import { Controller, Get, Param, Query } from "@nestjs/common";
import { AuditService } from "./audit.service";
import { Public } from "../common/decorators/public.decorator";
import { Roles } from "../common/decorators/roles.decorator";

@Controller("events/:eventId/audit-log")
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @Roles("organizer")
  list(
    @Param("eventId") eventId: string,
    @Query("since") since: string | undefined,
    @Query("action") action: string | undefined,
    @Query("cursor") cursor: string | undefined,
    @Query("limit") limit: string | undefined,
  ) {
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
