import { Module } from "@nestjs/common";
import { IssuanceModule } from "../issuance/issuance.module";
import { IssuersController, PublicIssuersController } from "./organizations.controller";
import { OrganizationsService } from "./organizations.service";

@Module({
  imports: [IssuanceModule],
  controllers: [IssuersController, PublicIssuersController],
  providers: [OrganizationsService],
  exports: [OrganizationsService],
})
export class OrganizationsModule {}
