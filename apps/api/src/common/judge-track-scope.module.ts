import { Module } from "@nestjs/common";

import { JudgeTrackScopeService } from "./judge-track-scope.service";

// Shared between JudgingModule (AssignmentsService, PairwiseService) and
// EventRoleInvitesModule (invite acceptance grants track scopes) — one
// provider, imported by both, same reasoning as EventRoleInvitesModule
// itself: the alternative is duplicating the judge_track_scopes join in
// each domain, which is exactly what this module replaced.
@Module({
  providers: [JudgeTrackScopeService],
  exports: [JudgeTrackScopeService],
})
export class JudgeTrackScopeModule {}
