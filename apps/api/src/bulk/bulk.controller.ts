import { BadRequestException, Body, Controller, Get, Param, Post, Res } from "@nestjs/common";
import type { FastifyReply } from "fastify";
import type { CurrentUser as CurrentUserType } from "@hackpulse/shared";
import { ExportService, EXPORTABLE_RESOURCES, type ExportableResource } from "./export.service";
import { ArchiveService } from "./archive.service";
import { toCsv } from "./csv";
import { CurrentUser } from "../auth/current-user.decorator";
import { Roles } from "../common/decorators/roles.decorator";

@Controller("events/:eventId")
export class BulkExportController {
  constructor(
    private readonly exportService: ExportService,
    private readonly archive: ArchiveService,
  ) {}

  // Declared before the parameterized :resourceWithExt route below —
  // Fastify's router prioritizes the static segment regardless, but this
  // keeps the intent obvious on read.
  @Get("export/archive")
  @Roles("organizer")
  exportArchive(@Param("eventId") eventId: string) {
    return this.archive.exportArchive(eventId);
  }

  // FR-EXP-01 — CSV export at every stage. :resourceWithExt carries the
  // ".csv" suffix (e.g. "teams.csv") rather than using a literal dot in
  // the route template, which not every router handles the same way.
  @Get("export/:resourceWithExt")
  @Roles("organizer")
  async exportCsv(
    @Param("eventId") eventId: string,
    @Param("resourceWithExt") resourceWithExt: string,
    @Res() reply: FastifyReply,
  ) {
    const resource = resourceWithExt.replace(/\.csv$/, "");
    if (!EXPORTABLE_RESOURCES.includes(resource as ExportableResource)) {
      throw new BadRequestException({
        error: {
          code: "VALIDATION_ERROR",
          message: `resource must be one of: ${EXPORTABLE_RESOURCES.join(", ")}`,
        },
      });
    }

    const rows = await this.exportService.export(eventId, resource as ExportableResource);
    reply.header("Content-Type", "text/csv; charset=utf-8");
    reply.header("Content-Disposition", `attachment; filename="${resource}.csv"`);
    reply.send(toCsv(rows as Record<string, unknown>[]));
  }
}

@Controller("import")
export class BulkImportController {
  constructor(private readonly archive: ArchiveService) {}

  // No @Roles() — importing creates a brand-new event and its importer
  // becomes that event's organizer, the same as POST /events (there is no
  // existing event's role to check yet).
  @Post("archive")
  importArchive(@Body() body: unknown, @CurrentUser() user: CurrentUserType) {
    return this.archive.importArchive(body, user);
  }
}
