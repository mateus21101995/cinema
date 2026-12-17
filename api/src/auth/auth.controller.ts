import { Body, Controller, Get, HttpCode, Post, Query, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { BusinessError } from '../common/errors.js';
import { RateLimit } from '../common/rate-limit.js';
import { PrismaService } from '../infra/prisma.service.js';
import { Auth, CurrentUser } from './auth.guard.js';
import { AudienceQuery, EmailDto, LoginDto, RefreshBodyDto, RegisterDto, SmsCodeLoginDto, SmsCodeRequestDto, StaffLoginDto, TransportQuery } from './auth.dto.js';
import { AuthService, cookieName } from './auth.service.js';
import type { Principal } from './principal.js';

const refreshCookie = (req: Request, audience: AudienceQuery['audience']) => {
  const value: unknown = req.cookies?.[cookieName(audience)];
  return typeof value === 'string' ? value : undefined;
};

@ApiTags('Autenticação')
@Controller()
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly prisma: PrismaService,
  ) {}

  @Post('auth/register/start')
  @HttpCode(204)
  @RateLimit(5)
  async startRegistration(@Body() dto: EmailDto) {
    await this.auth.startRegistration(dto.email);
  }

  @Post('auth/register')
  @RateLimit(10)
  register(@Body() dto: RegisterDto, @Query() q: TransportQuery, @Res({ passthrough: true }) res: Response) {
    return this.auth.register(dto, res, q.transport);
  }

  @Post('auth/login')
  @HttpCode(200)
  @RateLimit(20)
  login(@Body() dto: LoginDto, @Query() { audience, transport }: AudienceQuery, @Res({ passthrough: true }) res: Response) {
    if (audience === 'staff') throw new BusinessError('USE_STAFF_LOGIN', 'O painel /staff entra com PIN.');
    return this.auth.login(dto, audience, res, transport);
  }

  @Post('auth/otp')
  @HttpCode(204)
  @RateLimit(5)
  async requestSmsCode(@Body() dto: SmsCodeRequestDto) {
    await this.auth.requestSmsCode(dto.phone);
  }

  @Post('auth/otp/verify')
  @HttpCode(200)
  @RateLimit(10)
  smsLogin(@Body() dto: SmsCodeLoginDto, @Query() q: TransportQuery, @Res({ passthrough: true }) res: Response) {
    return this.auth.loginWithSmsCode(dto.phone, dto.code, res, q.transport);
  }

  @Post('staff/login')
  @HttpCode(200)
  @RateLimit(20)
  staffLogin(@Body() dto: StaffLoginDto, @Res({ passthrough: true }) res: Response) {
    return this.auth.staffLogin(dto, res);
  }

  /** Nova sessão a partir do cookie de refresh (rotativo). */
  @Post('auth/refresh')
  @HttpCode(200)
  @RateLimit(60)
  refresh(@Query() { audience, transport }: AudienceQuery, @Body() body: RefreshBodyDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = transport === 'body' ? body.refreshToken : refreshCookie(req, audience);
    return this.auth.refresh(audience, token, res, transport);
  }

  @Post('auth/logout')
  @HttpCode(204)
  async logout(@Query() { audience, transport }: AudienceQuery, @Body() body: RefreshBodyDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(audience, transport === 'body' ? body.refreshToken : refreshCookie(req, audience), res);
  }

  @Get('auth/me')
  @Auth()
  async me(@CurrentUser() user: Principal) {
    const u = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { id: true, name: true, email: true, phone: true, role: true, points: true, credit: true },
    });
    return { ...u, cinemaId: user.cinemaId, post: user.post, roomId: user.roomId, audience: user.audience };
  }
}
