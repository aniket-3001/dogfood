import { Module } from "@nestjs/common";
import { EventsController } from "./events.controller";
import { EventsService } from "./events.service";
import { CustomQuestionsController } from "./custom-questions.controller";
import { CustomQuestionsService } from "./custom-questions.service";

@Module({
  controllers: [EventsController, CustomQuestionsController],
  providers: [EventsService, CustomQuestionsService],
})
export class EventsModule {}
