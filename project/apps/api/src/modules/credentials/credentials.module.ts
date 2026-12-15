import { Module } from "@nestjs/common";
import { IssuanceModule } from "../issuance/issuance.module";
import { CredentialsController } from "./credentials.controller";
import { CredentialsService } from "./credentials.service";
import { HolderController } from "./holder.controller";

@Module({
  imports: [IssuanceModule],
  controllers: [CredentialsController, HolderController],
  providers: [CredentialsService],
  exports: [CredentialsService],
})
export class CredentialsModule {}
