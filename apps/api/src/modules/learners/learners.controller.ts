import { Body, Controller, Get, Headers, Param, Patch, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { AuthenticatedUser } from "../../common/auth/auth-user.interface";
import { CurrentUser } from "../../common/auth/current-user.decorator";
import { Roles } from "../../common/auth/roles.decorator";
import { CorrelationId } from "../../common/correlation-id.decorator";
import { CreateLearnerDto } from "./dto/create-learner.dto";
import { ListLearnersQueryDto } from "./dto/list-learners-query.dto";
import { UpdateLearnerDto } from "./dto/update-learner.dto";
import { LearnersService } from "./learners.service";

@ApiTags("Learners")
@ApiBearerAuth()
@Controller("learners")
export class LearnersController {
  constructor(private readonly learnersService: LearnersService) {}

  @Post()
  @Roles(Role.ISSUER_OPERATOR, Role.ISSUER_APPROVER)
  @ApiOperation({ summary: "Tạo hồ sơ học viên trong tổ chức" })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateLearnerDto,
    @CorrelationId() correlationId: string,
  ) {
    return this.learnersService.create(user, dto, correlationId);
  }

  @Post("import")
  @Roles(Role.ISSUER_OPERATOR, Role.ISSUER_APPROVER)
  @ApiOperation({
    summary: "Nhập hàng loạt hồ sơ học viên từ CSV hoặc JSON (tối đa 5 MB / 2.000 dòng)",
  })
  importBulk(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
    @Headers("content-type") contentType: string | undefined,
    @Query("organizationId") organizationId: string | undefined,
    @CorrelationId() correlationId: string,
  ) {
    return this.learnersService.importBulk(user, body, contentType, organizationId, correlationId);
  }

  @Get()
  @Roles(Role.SYSTEM_ADMIN, Role.ISSUER_OPERATOR, Role.ISSUER_APPROVER, Role.AUDITOR)
  @ApiOperation({ summary: "Danh sách học viên trong phạm vi tổ chức" })
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: ListLearnersQueryDto) {
    return this.learnersService.findAll(user, query);
  }

  @Get(":id")
  @Roles(Role.SYSTEM_ADMIN, Role.ISSUER_OPERATOR, Role.ISSUER_APPROVER, Role.AUDITOR)
  @ApiOperation({ summary: "Chi tiết học viên" })
  getOne(@CurrentUser() user: AuthenticatedUser, @Param("id") id: string) {
    return this.learnersService.findOne(user, id);
  }

  @Patch(":id")
  @Roles(Role.ISSUER_OPERATOR, Role.ISSUER_APPROVER)
  @ApiOperation({ summary: "Cập nhật thông tin học viên" })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() dto: UpdateLearnerDto,
    @CorrelationId() correlationId: string,
  ) {
    return this.learnersService.update(user, id, dto, correlationId);
  }
}
