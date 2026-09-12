import { Module } from "@nestjs/common";
import { CommentsController } from "./comments.controller";
import { CommentsService } from "./comments.service";
import { RateLimiterService } from "../common/rate-limiter.service";

@Module({
  controllers: [CommentsController],
  providers: [CommentsService, RateLimiterService],
})
export class CommentsModule {}
