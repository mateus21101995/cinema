import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Auth, CurrentUser } from '../auth/auth.guard.js';
import { cookieName } from '../auth/auth.service.js';
import type { Principal } from '../auth/principal.js';
import { DeviceId } from '../common/device.js';
import { RateLimit } from '../common/rate-limit.js';
import {
  CancelOrderDto,
  ChangePasswordDto,
  DeleteAccountDto,
  ExchangeDto,
  ExchangeQuoteDto,
  OrdersScopeQuery,
  UpdateProfileDto,
} from './account.dto.js';
import { AccountService } from './account.service.js';
import { ExchangeService } from './exchange.service.js';

/** Conta do cliente (cap. 3.3, 9.2). Só sessões do site; cada cliente só vê o que é seu. */
@ApiTags('Conta')
@Controller('me')
@Auth({ roles: ['CUSTOMER'], audience: ['customer'] })
export class AccountController {
  constructor(
    private readonly account: AccountService,
    private readonly exchanges: ExchangeService,
  ) {}

  @Get()
  profile(@CurrentUser() user: Principal) {
    return this.account.profile(user.id);
  }

  @Patch()
  @RateLimit(30)
  update(@CurrentUser() user: Principal, @Body() dto: UpdateProfileDto) {
    return this.account.update(user.id, dto);
  }

  @Post('password')
  @HttpCode(204)
  @RateLimit(5)
  async changePassword(@CurrentUser() user: Principal, @Body() dto: ChangePasswordDto) {
    await this.account.changePassword(user.id, dto.current, dto.password);
  }

  /** RN-82. Também apaga o cookie de sessão deste navegador. */
  @Delete()
  @HttpCode(204)
  @RateLimit(5)
  async remove(@CurrentUser() user: Principal, @Body() dto: DeleteAccountDto, @Res({ passthrough: true }) res: Response) {
    await this.account.deleteAccount(user.id, dto.password);
    res.clearCookie(cookieName('customer'), { path: '/api/v1/auth' });
  }

  @Get('points')
  points(@CurrentUser() user: Principal) {
    return this.account.pointsSummary(user.id);
  }

  @Get('orders')
  orders(@CurrentUser() user: Principal, @Query() { scope }: OrdersScopeQuery) {
    return this.account.orders(user.id, scope ?? 'upcoming');
  }

  @Get('orders/:id')
  order(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.account.order(user.id, id);
  }

  @Post('orders/:id/cancel')
  @HttpCode(200)
  @RateLimit(10)
  cancel(@CurrentUser() user: Principal, @Param('id') id: string, @Body() dto: CancelOrderDto) {
    return this.account.cancel(user.id, id, dto.reason);
  }

  @Post('orders/:id/exchange/quote')
  @HttpCode(200)
  @RateLimit(60)
  exchangeQuote(@CurrentUser() user: Principal, @Param('id') id: string, @Body() dto: ExchangeQuoteDto, @DeviceId() device: string) {
    return this.exchanges.quote(user.id, id, dto, device);
  }

  @Post('orders/:id/exchange')
  @HttpCode(200)
  @RateLimit(10)
  exchange(@CurrentUser() user: Principal, @Param('id') id: string, @Body() dto: ExchangeDto, @DeviceId() device: string) {
    return this.exchanges.exchange(user.id, id, dto, device);
  }

  @Get('orders/:id/exchange/:paymentId')
  exchangeStatus(@CurrentUser() user: Principal, @Param('id') id: string, @Param('paymentId') paymentId: string) {
    return this.exchanges.paymentStatus(user.id, id, paymentId);
  }
}
