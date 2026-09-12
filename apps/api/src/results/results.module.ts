import { Module } from "@nestjs/common";
import { ResultsController } from "./results.controller";
import { ResultsService } from "./results.service";
import { JudgingModule } from "../judging/judging.module";
import { VotingModule } from "../voting/voting.module";
import { AuditModule } from "../audit/audit.module";
import { WebhooksModule } from "../webhooks/webhooks.module";

@Module({
  imports: [JudgingModule, VotingModule, AuditModule, WebhooksModule],
  controllers: [ResultsController],
  providers: [ResultsService],
})
export class ResultsModule {}
