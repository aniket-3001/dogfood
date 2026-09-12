import { Controller, Get, Param, Query } from "@nestjs/common";
import { NormalizationService } from "./normalization.service";
import { Roles } from "../common/decorators/roles.decorator";

@Controller("events/:eventId/judging/results")
export class ResultsController {
  constructor(private readonly normalization: NormalizationService) {}

  @Get()
  @Roles("organizer")
  results(@Query("rubricId") rubricId: string) {
    return this.normalization.getResults(rubricId);
  }

  @Get("normalization-proof")
  @Roles("organizer")
  normalizationProof(@Query("rubricId") rubricId: string) {
    return this.normalization.getNormalizationProof(rubricId);
  }
}
