import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Auth, CurrentUser } from '../../auth/auth.guard.js';
import type { Principal } from '../../auth/principal.js';
import { RateLimit } from '../../common/rate-limit.js';
import { BACKOFFICE, MANAGERS } from './common.js';
import { OrderSearchQuery, RefundDecisionDto, RefundListQuery, StaffRefundDto } from './orders.dto.js';
import { AdminOrdersService } from './orders.service.js';

/** Vendas e bilhetes (`/admin/orders`, com `/refund` e `/resend`). */
@ApiTags('Backoffice: vendas')
@Controller('admin/orders')
@Auth({ audience: ['backoffice'], roles: BACKOFFICE })
export class AdminOrdersController {
  constructor(private readonly orders: AdminOrdersService) {}

  @Get()
  search(@CurrentUser() user: Principal, @Query() q: OrderSearchQuery) {
    return this.orders.search(user, q);
  }

  @Get(':id')
  detail(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.orders.detail(user, id);
  }

  @Post(':id/resend')
  @HttpCode(200)
  @RateLimit(20)
  resend(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.orders.resend(user, id);
  }

  @Post(':id/refund')
  @HttpCode(200)
  @RateLimit(30)
  refund(@CurrentUser() user: Principal, @Param('id') id: string, @Body() dto: StaffRefundDto) {
    return this.orders.refund(user, id, dto);
  }
}

/** Reembolsos: fila de aprovação (RN-46) e histórico. */
@ApiTags('Backoffice: vendas')
@Controller('admin/refunds')
@Auth({ audience: ['backoffice'], roles: BACKOFFICE })
export class AdminRefundsController {
  constructor(private readonly orders: AdminOrdersService) {}

  @Get()
  list(@CurrentUser() user: Principal, @Query() q: RefundListQuery) {
    return this.orders.refundList(user, q);
  }

  @Post(':id/decision')
  @HttpCode(200)
  @Auth({ audience: ['backoffice'], roles: MANAGERS })
  decide(@CurrentUser() user: Principal, @Param('id') id: string, @Body() dto: RefundDecisionDto) {
    return this.orders.decide(user, id, dto);
  }
}
