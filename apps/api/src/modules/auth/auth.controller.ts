import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { Request, Response } from "express";
import { ExtractJwt } from "passport-jwt";
import { AuthenticatedUser } from "../../common/auth/auth-user.interface";
import { CurrentUser } from "../../common/auth/current-user.decorator";
import { Public } from "../../common/auth/public.decorator";
import { CorrelationId } from "../../common/correlation-id.decorator";
import { AppEnv } from "../../config/env.schema";
import {
  AUTH_COOKIE_NAME,
  buildAuthCookieOptions,
  buildClearAuthCookieOptions,
  extractTokenFromCookie,
  parseExpiresInMs,
} from "./auth-cookie";
import { AuthService } from "./auth.service";
import { LoginDto } from "./dto/login.dto";

@ApiTags("Auth")
@Controller("auth")
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly config: ConfigService<AppEnv, true>,
  ) {}

  @Post("login")
  @Public()
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({
    summary: "Đăng nhập bằng email và mật khẩu để nhận JWT access token và HttpOnly cookie",
  })
  async login(
    @Body() dto: LoginDto,
    @CorrelationId() correlationId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login(dto, correlationId);
    const nodeEnv = this.config.get("NODE_ENV", { infer: true });
    const expiresIn = this.config.get("JWT_EXPIRES_IN", { infer: true });
    const sameSite = this.config.get("AUTH_COOKIE_SAME_SITE", { infer: true });
    res.cookie(
      AUTH_COOKIE_NAME,
      result.accessToken,
      buildAuthCookieOptions(nodeEnv, parseExpiresInMs(expiresIn), sameSite),
    );
    return result;
  }

  @Post("logout")
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Đăng xuất và xóa HttpOnly cookie phiên làm việc" })
  logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @CorrelationId() correlationId: string,
  ) {
    const rawToken = ExtractJwt.fromAuthHeaderAsBearerToken()(req) ?? extractTokenFromCookie(req);
    const nodeEnv = this.config.get("NODE_ENV", { infer: true });
    const sameSite = this.config.get("AUTH_COOKIE_SAME_SITE", { infer: true });
    res.clearCookie(AUTH_COOKIE_NAME, buildClearAuthCookieOptions(nodeEnv, sameSite));
    return this.authService.logout(rawToken, correlationId);
  }

  @Get("me")
  @ApiBearerAuth()
  @ApiOperation({ summary: "Lấy thông tin tài khoản đang đăng nhập" })
  me(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.me(user);
  }
}
