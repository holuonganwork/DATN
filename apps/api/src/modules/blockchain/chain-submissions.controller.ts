import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Res } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { Response } from "express";
import { AuthenticatedUser } from "../../common/auth/auth-user.interface";
import { CurrentUser } from "../../common/auth/current-user.decorator";
import { Roles } from "../../common/auth/roles.decorator";
import { CorrelationId } from "../../common/correlation-id.decorator";
import { ChainSubmissionsService } from "./chain-submissions.service";
import { SubmitChainTxDto } from "./dto/submit-chain-tx.dto";

@ApiTags("Blockchain")
@ApiBearerAuth()
@Controller("chain-submissions")
export class ChainSubmissionsController {
  constructor(private readonly chainSubmissionsService: ChainSubmissionsService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  @Roles(Role.ISSUER_OPERATOR, Role.ISSUER_APPROVER)
  @ApiOperation({ summary: "Ghi nhận txHash đã ký và đối chiếu receipt/event trên chuỗi" })
  async submit(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SubmitChainTxDto,
    @CorrelationId() correlationId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.chainSubmissionsService.submit(user, dto, correlationId);
    if (result.pending) {
      res.status(HttpStatus.ACCEPTED);
    }
    return result.transaction;
  }

  @Get(":id")
  @Roles(Role.SYSTEM_ADMIN, Role.ISSUER_OPERATOR, Role.ISSUER_APPROVER, Role.AUDITOR)
  @ApiOperation({ summary: "Tra cứu trạng thái giao dịch blockchain đã ghi nhận" })
  getOne(@CurrentUser() user: AuthenticatedUser, @Param("id") id: string) {
    return this.chainSubmissionsService.findOne(user, id);
  }
}
