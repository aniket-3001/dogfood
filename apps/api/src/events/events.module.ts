import { Module } from "@nestjs/common";
import { EventsController } from "./events.controller";
import { EventsService } from "./events.service";
import { CustomQuestionsController } from "./custom-questions.controller";
import { CustomQuestionsService } from "./custom-questions.service";
import { PrizesController } from "./prizes.controller";
import { PrizesService } from "./prizes.service";

@Module({
  controllers: [EventsController, CustomQuestionsController, PrizesController],
  providers: [EventsService, CustomQuestionsService, PrizesService],
})
export class EventsModule {}
