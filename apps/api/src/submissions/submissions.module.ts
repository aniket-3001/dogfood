import { Module } from "@nestjs/common";
import { SubmissionsController } from "./submissions.controller";
import { SubmissionsService } from "./submissions.service";
import { WebhooksModule } from "../webhooks/webhooks.module";
import { RateLimiterService } from "../common/rate-limiter.service";
import { AuditModule } from "../audit/audit.module";

@Module({
  imports: [WebhooksModule, AuditModule],
  controllers: [SubmissionsController],
  providers: [SubmissionsService, RateLimiterService],
})
export class SubmissionsModule {}
