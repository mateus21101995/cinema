import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, Matches } from 'class-validator';
import type { Response } from 'express';
import { Auth, CurrentUser } from '../../auth/auth.guard.js';
import type { Principal } from '../../auth/principal.js';
import { RateLimit } from '../../common/rate-limit.js';
import { BoxOfficeHoldDto, BoxOfficeQuoteDto, BoxOfficeSaleDto, PayReservationDto } from './box-office.dto.js';
import { BoxOfficeService } from './box-office.service.js';
import { BACKOFFICE } from './common.js';
import { AdminOrdersService } from './orders.service.js';

class SessionsQuery {
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) date?: string;
  @IsOptional() @IsString() cinemaId?: string;
}

/** Bilheteira (cap. 3.5, 9.4 `/admin/box-office/orders`): BOX_OFFICE, MANAGER e ADMIN. */
@ApiTags('Backoffice: bilheteira')
@Controller('admin/box-office')
@Auth({ audience: ['backoffice'], roles: BACKOFFICE })
export class BoxOfficeController {
  constructor(
    private readonly boxOffice: BoxOfficeService,
    private readonly orders: AdminOrdersService,
  ) {}

  @Get('sessions')
  sessions(@CurrentUser() user: Principal, @Query() q: SessionsQuery) {
    return this.boxOffice.sessions(user, q.cinemaId, q.date);
  }

  @Get('sessions/:id/seats')
  seats(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.boxOffice.seatMap(user, id);
  }

  @Post('holds')
  @RateLimit(120)
  hold(@CurrentUser() user: Principal, @Body() dto: BoxOfficeHoldDto) {
    return this.boxOffice.hold(user, dto);
  }

  @Delete('holds/:id')
  @HttpCode(204)
  async release(@CurrentUser() user: Principal, @Param('id') id: string) {
    await this.boxOffice.release(user, id);
  }

  @Post('quote')
  @HttpCode(200)
  quote(@CurrentUser() user: Principal, @Body() dto: BoxOfficeQuoteDto) {
    return this.boxOffice.quote(user, dto);
  }

  /** Venda ao balcão. Cabeçalho Idempotency-Key opcional: repetir não vende duas vezes. */
  @Post('orders')
  @RateLimit(60)
  sell(@CurrentUser() user: Principal, @Body() dto: BoxOfficeSaleDto, @Headers('idempotency-key') key?: string) {
    return this.boxOffice.sell(user, dto, key?.slice(0, 100));
  }

  /** Procurar um pedido ou reserva pelo código (ex.: ZC-48371). */
  @Get('orders/by-code/:code')
  byCode(@CurrentUser() user: Principal, @Param('code') code: string) {
    return this.orders.byCode(user, code);
  }

  /** Cap. 10.5: receber o pagamento de uma reserva feita no site. */
  @Post('orders/:id/pay')
  @HttpCode(200)
  @RateLimit(60)
  pay(@CurrentUser() user: Principal, @Param('id') id: string, @Body() dto: PayReservationDto, @Headers('idempotency-key') key?: string) {
    return this.boxOffice.payReservation(user, id, dto, key?.slice(0, 100));
  }

  @Get('orders/:id/ticket.pdf')
  async ticket(@CurrentUser() user: Principal, @Param('id') id: string, @Res() res: Response) {
    const { code, pdf } = await this.boxOffice.ticket(user, id);
    res
      .setHeader('Content-Type', 'application/pdf')
      .setHeader('Content-Disposition', `inline; filename="bilhete-${code}.pdf"`)
      .setHeader('Cache-Control', 'private, no-store')
      .send(pdf);
  }
}
