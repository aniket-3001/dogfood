import { Module } from "@nestjs/common";
import { EventRoleInvitesService } from "./event-role-invites.service";
import { AuditModule } from "../../audit/audit.module";

// Shared between JudgingModule (JudgesService delegates here) and
// EventsModule (OrganizersController uses it directly) — one provider,
// imported by both, rather than duplicating the invite/accept/decline
// state machine in each domain.
@Module({
  imports: [AuditModule],
  providers: [EventRoleInvitesService],
  exports: [EventRoleInvitesService],
})
export class EventRoleInvitesModule {}
