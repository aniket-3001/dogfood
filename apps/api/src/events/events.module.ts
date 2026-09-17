import { Module } from "@nestjs/common";
import { EventsController } from "./events.controller";
import { EventsService } from "./events.service";
import { CustomQuestionsController } from "./custom-questions.controller";
import { CustomQuestionsService } from "./custom-questions.service";
import { PrizesController } from "./prizes.controller";
import { PrizesService } from "./prizes.service";
import { OrganizersController } from "./organizers.controller";
import { EventRoleInvitesModule } from "../common/event-roles/event-role-invites.module";

@Module({
  imports: [EventRoleInvitesModule],
  controllers: [EventsController, CustomQuestionsController, PrizesController, OrganizersController],
  providers: [EventsService, CustomQuestionsService, PrizesService],
})
export class EventsModule {}
