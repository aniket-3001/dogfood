import { Module } from "@nestjs/common";
import { BulkExportController, BulkImportController } from "./bulk.controller";
import { ExportService } from "./export.service";
import { ArchiveService } from "./archive.service";

@Module({
  controllers: [BulkExportController, BulkImportController],
  providers: [ExportService, ArchiveService],
})
export class BulkModule {}
