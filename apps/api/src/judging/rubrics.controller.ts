import { Body, Controller, Get, Param, Post } from "@nestjs/common";
import { CreateRubricInput } from "@hackpulse/shared";
import { RubricsService } from "./rubrics.service";
import { Roles } from "../common/decorators/roles.decorator";
import { ZodValidationPipe } from "../common/pipes/zod-validation.pipe";

@Controller("events/:eventId/judging/rubrics")
export class RubricsController {
  constructor(private readonly rubrics: RubricsService) {}

  @Post()
  @Roles("organizer")
  create(
    @Param("eventId") eventId: string,
    @Body(new ZodValidationPipe(CreateRubricInput)) body: CreateRubricInput,
  ) {
    return this.rubrics.create(eventId, body);
  }

  @Get()
  @Roles("organizer", "judge")
  list(@Param("eventId") eventId: string) {
    return this.rubrics.listForEvent(eventId);
  }

  @Get(":rubricId")
  @Roles("organizer", "judge")
  findOne(@Param("rubricId") rubricId: string) {
    return this.rubrics.findOne(rubricId);
  }
}
