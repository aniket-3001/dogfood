import { Module } from "@nestjs/common";
import { BullModule } from "@nestjs/bullmq";
import { CertificatesController } from "./certificates.controller";
import { CertificatesService } from "./certificates.service";
import { CertificateProcessor } from "./certificate.processor";
import { SigningKeyService } from "./signing-key.service";
import { WebhooksModule } from "../webhooks/webhooks.module";

@Module({
  imports: [BullModule.registerQueue({ name: "certificates" }), WebhooksModule],
  controllers: [CertificatesController],
  providers: [CertificatesService, CertificateProcessor, SigningKeyService],
})
export class CertificatesModule {}
