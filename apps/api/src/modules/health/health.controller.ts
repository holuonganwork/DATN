import { Controller, Get } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Public } from "../../common/auth/public.decorator";
import { AppEnv } from "../../config/env.schema";
import { PrismaService } from "../../prisma/prisma.service";

@ApiTags("Health")
@Controller("health")
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppEnv, true>,
  ) {}

  @Get()
  @Public()
  @ApiOperation({ summary: "Kiểm tra tình trạng kết nối cơ sở dữ liệu và API" })
  async check() {
    await this.prisma.$queryRaw`SELECT 1`;
    const issuanceMode = this.config.get("ISSUANCE_MODE", { infer: true });
    const mode = issuanceMode === "offchain" ? "OFF_CHAIN" : issuanceMode.toUpperCase();
    return { status: "ok", database: "up", mode };
  }
}
