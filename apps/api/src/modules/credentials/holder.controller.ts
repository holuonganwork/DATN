import { Controller, Get } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { AuthenticatedUser } from "../../common/auth/auth-user.interface";
import { CurrentUser } from "../../common/auth/current-user.decorator";
import { Roles } from "../../common/auth/roles.decorator";
import { CredentialsService } from "./credentials.service";

@ApiTags("Holder Portal")
@ApiBearerAuth()
@Controller("holder")
export class HolderController {
  constructor(private readonly credentialsService: CredentialsService) {}

  @Get("credentials")
  @Roles(Role.HOLDER)
  @ApiOperation({ summary: "Danh sách chứng chỉ đã phát hành của học viên đăng nhập" })
  listMyCredentials(@CurrentUser() user: AuthenticatedUser) {
    return this.credentialsService.findHolderCredentials(user);
  }
}
