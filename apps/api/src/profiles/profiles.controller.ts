import { Body, Controller, Get, Param, Patch } from "@nestjs/common";
import { UpdateProfileInput, type CurrentUser as CurrentUserType } from "@hackpulse/shared";
import { ProfilesService } from "./profiles.service";
import { CurrentUser } from "../auth/current-user.decorator";
import { Public } from "../common/decorators/public.decorator";
import { ZodValidationPipe } from "../common/pipes/zod-validation.pipe";

@Controller()
export class ProfilesController {
  constructor(private readonly profiles: ProfilesService) {}

  @Get("users/me/profile")
  getMine(@CurrentUser() user: CurrentUserType) {
    return this.profiles.getMine(user.id);
  }

  @Patch("users/me/profile")
  update(
    @Body(new ZodValidationPipe(UpdateProfileInput)) body: UpdateProfileInput,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.profiles.update(user.id, body);
  }

  // Public so a submission's gallery card or team roster can link a
  // participant's name to their profile without requiring the visitor to
  // be signed in — visibility is enforced field-by-field in the service,
  // not by gating the whole route.
  @Get("users/:userId/profile")
  @Public()
  getPublic(@Param("userId") userId: string, @CurrentUser() currentUser: CurrentUserType | null) {
    const isPrivileged = currentUser?.id === userId || !!currentUser?.isAdmin;
    return this.profiles.getPublic(userId, isPrivileged);
  }
}
