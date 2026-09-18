import { Module } from "@nestjs/common";
import { BulkExportController, BulkImportController } from "./bulk.controller";
import { ExportService } from "./export.service";
import { ArchiveService } from "./archive.service";
import { CsvImportService } from "./csv-import.service";
import { AuditModule } from "../audit/audit.module";

@Module({
  imports: [AuditModule],
  controllers: [BulkExportController, BulkImportController],
  providers: [ExportService, ArchiveService, CsvImportService],
})
export class BulkModule {}
