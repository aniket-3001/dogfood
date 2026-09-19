import type { CurrentUser as CurrentUserType } from "@hackpulse/shared";
import { BadRequestException, Body, Controller, Get, Param, Post, Res } from "@nestjs/common";
import type { FastifyReply } from "fastify";

import { AuditService } from "../audit/audit.service";
import { CurrentUser } from "../auth/current-user.decorator";
import { Roles } from "../common/decorators/roles.decorator";
import { ArchiveService } from "./archive.service";
import { toCsv } from "./csv";
import {
  CSV_IMPORTABLE_RESOURCES,
  type CsvImportableResource,
  CsvImportService,
} from "./csv-import.service";
import { EXPORTABLE_RESOURCES, type ExportableResource, ExportService } from "./export.service";

@Controller("events/:eventId")
export class BulkExportController {
  constructor(
    private readonly exportService: ExportService,
    private readonly archive: ArchiveService,
    private readonly csvImport: CsvImportService,
    private readonly audit: AuditService,
  ) {}

  // Declared before the parameterized :resourceWithExt route below —
  // Fastify's router prioritizes the static segment regardless, but this
  // keeps the intent obvious on read.
  @Get("export/archive")
  @Roles("organizer")
  async exportArchive(@Param("eventId") eventId: string, @CurrentUser() user: CurrentUserType) {
    const result = await this.archive.exportArchive(eventId);
    // FR-ABUSE-05 "export" — logged after the export actually succeeds.
    await this.audit.log({
      eventId,
      actorUserId: user.id,
      action: "export.archive",
      resourceType: "event",
      resourceId: eventId,
    });
    return result;
  }

  // FR-EXP-01 — CSV export at every stage. :resourceWithExt carries the
  // ".csv" suffix (e.g. "teams.csv") rather than using a literal dot in
  // the route template, which not every router handles the same way.
  @Get("export/:resourceWithExt")
  @Roles("organizer")
  async exportCsv(
    @Param("eventId") eventId: string,
    @Param("resourceWithExt") resourceWithExt: string,
    @CurrentUser() user: CurrentUserType,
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
    // FR-ABUSE-05 "export" — logged after the export actually succeeds,
    // before the reply is sent (the reply itself can't fail this call).
    await this.audit.log({
      eventId,
      actorUserId: user.id,
      action: "export.csv",
      resourceType: "event",
      resourceId: eventId,
      metadata: { resource },
    });
    reply.header("Content-Type", "text/csv; charset=utf-8");
    reply.header("Content-Disposition", `attachment; filename="${resource}.csv"`);
    reply.send(toCsv(rows as Record<string, unknown>[]));
  }

  // FR-BULK-01 — bulk-import registrations/teams/submissions via CSV, one
  // row at a time. The CSV text travels as a JSON field rather than a raw
  // text/csv or multipart body: this stays consistent with the rest of the
  // API (JSON in, JSON out) without pulling in a multipart-parsing
  // dependency for a single upload endpoint.
  @Post("import/:resource")
  @Roles("organizer")
  async importCsv(
    @Param("eventId") eventId: string,
    @Param("resource") resource: string,
    @Body() body: { csv?: string },
    @CurrentUser() user: CurrentUserType,
  ) {
    if (!CSV_IMPORTABLE_RESOURCES.includes(resource as CsvImportableResource)) {
      throw new BadRequestException({
        error: {
          code: "VALIDATION_ERROR",
          message: `resource must be one of: ${CSV_IMPORTABLE_RESOURCES.join(", ")}`,
        },
      });
    }
    if (!body?.csv) {
      throw new BadRequestException({
        error: { code: "VALIDATION_ERROR", message: 'Request body must include a "csv" field' },
      });
    }

    const report = await this.csvImport.import(
      eventId,
      resource as CsvImportableResource,
      body.csv,
    );
    // FR-ABUSE-05 "import" — logged once per upload, not per row; the
    // per-row outcome is in the response, not the audit trail.
    await this.audit.log({
      eventId,
      actorUserId: user.id,
      action: "import.csv",
      resourceType: "event",
      resourceId: eventId,
      metadata: { resource, succeeded: report.succeeded, failed: report.failed },
    });
    return report;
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
