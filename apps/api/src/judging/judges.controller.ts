import { Body, Controller, Param, Post } from "@nestjs/common";
import { InviteJudgeInput } from "@hackpulse/shared";
import { JudgesService } from "./judges.service";
import { Roles } from "../common/decorators/roles.decorator";
import { ZodValidationPipe } from "../common/pipes/zod-validation.pipe";

@Controller("events/:eventId/judges")
export class JudgesController {
  constructor(private readonly judges: JudgesService) {}

  @Post()
  @Roles("organizer")
  invite(
    @Param("eventId") eventId: string,
    @Body(new ZodValidationPipe(InviteJudgeInput)) body: InviteJudgeInput,
  ) {
    return this.judges.invite(eventId, body);
  }
}
