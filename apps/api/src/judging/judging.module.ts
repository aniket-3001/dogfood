import { Module } from "@nestjs/common";
import { JudgesController } from "./judges.controller";
import { JudgesService } from "./judges.service";
import { RubricsController } from "./rubrics.controller";
import { RubricsService } from "./rubrics.service";
import { AssignmentsController } from "./assignments.controller";
import { AssignmentsService } from "./assignments.service";
import { ScoringController } from "./scoring.controller";
import { ScoringService } from "./scoring.service";
import { ResultsController } from "./results.controller";
import { NormalizationService } from "./normalization.service";
import { AssignmentOwnershipGuard } from "./guards/assignment-ownership.guard";
import { WebhooksModule } from "../webhooks/webhooks.module";

@Module({
  imports: [WebhooksModule],
  controllers: [
    JudgesController,
    RubricsController,
    AssignmentsController,
    ScoringController,
    ResultsController,
  ],
  providers: [
    JudgesService,
    RubricsService,
    AssignmentsService,
    ScoringService,
    NormalizationService,
    AssignmentOwnershipGuard,
  ],
  exports: [NormalizationService],
})
export class JudgingModule {}
