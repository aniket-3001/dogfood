import { Controller, Get, Param, Query } from "@nestjs/common";
import { AuditService } from "./audit.service";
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

  @Get("verify")
  @Roles("organizer")
  verify(@Param("eventId") eventId: string) {
    return this.audit.verifyChain(eventId);
  }
}
