import { Module } from "@nestjs/common";
import { VotingController } from "./voting.controller";
import { VotingService } from "./voting.service";
import { RateLimiterService } from "../common/rate-limiter.service";
import { AuditModule } from "../audit/audit.module";

@Module({
  imports: [AuditModule],
  controllers: [VotingController],
  providers: [VotingService, RateLimiterService],
  exports: [VotingService],
})
export class VotingModule {}
