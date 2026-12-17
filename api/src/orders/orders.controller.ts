import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Auth, CurrentUser } from '../auth/auth.guard.js';
import type { Principal } from '../auth/principal.js';
import { DeviceId } from '../common/device.js';
import { BusinessError } from '../common/errors.js';
import { RateLimit } from '../common/rate-limit.js';
import { ticketPdf } from '../tickets/ticket-pdf.js';
import { OrderAccessGuard } from './order-access.guard.js';
import { CreateOrderDto, QuoteDto } from './orders.dto.js';
import { OrdersService, ticketTokenFor } from './orders.service.js';

@ApiTags('Pedidos')
@Controller()
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get('sessions/:id/snacks')
  snacks(@Param('id') id: string) {
    return this.orders.snacksFor(id);
  }

  @Post('orders/quote')
  @HttpCode(200)
  @RateLimit(120)
  @Auth({ optional: true, audience: ['customer'] })
  quote(@Body() dto: QuoteDto, @DeviceId() device: string, @CurrentUser() user?: Principal) {
    return this.orders.quote(dto, device, user?.id);
  }

  @Post('orders')
  @RateLimit(30)
  @Auth({ optional: true, audience: ['customer'] })
  create(@Body() dto: CreateOrderDto, @DeviceId() device: string, @CurrentUser() user?: Principal) {
    // Com sessão de cliente, o pedido fica na conta (pontos, crédito, Os meus bilhetes).
    return this.orders.create(dto, device, user?.id);
  }

  @Post('orders/:id/reserve')
  @HttpCode(204)
  @UseGuards(OrderAccessGuard)
  async reserve(@Param('id') id: string) {
    await this.orders.reserve(id);
  }

  @Get('orders/:code')
  async find(@Param('code') code: string, @Headers('x-order-token') token?: string) {
    return this.orders.view(await this.orders.findByCode(code, token));
  }

  /** O token vai no endereço porque o PDF é aberto por um link normal. */
  @Get('orders/:code/ticket.pdf')
  async pdf(@Param('code') code: string, @Query('t') token: string, @Res() res: Response) {
    const order = await this.orders.findByCode(code, token);
    if (order.status !== 'ISSUED') throw new BusinessError('TICKET_NOT_ISSUED', 'O bilhete ainda não foi emitido.');
    const pdf = await ticketPdf(order, ticketTokenFor(order));
    res
      .setHeader('Content-Type', 'application/pdf')
      .setHeader('Content-Disposition', `attachment; filename="bilhete-${order.code}.pdf"`)
      .setHeader('Cache-Control', 'private, no-store')
      .send(pdf);
  }
}
