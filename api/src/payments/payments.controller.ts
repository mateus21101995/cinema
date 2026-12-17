import { Body, Controller, Get, Headers, HttpCode, Param, Post, RawBody, UseGuards } from '@nestjs/common';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { PaymentMethod } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEnum, IsOptional, Matches } from 'class-validator';
import { BusinessError } from '../common/errors.js';
import { RateLimit } from '../common/rate-limit.js';
import { OrderAccessGuard } from '../orders/order-access.guard.js';
import { normalizePhone } from '../orders/orders.dto.js';
import { PaymentsService } from './payments.service.js';

export class PayDto {
  @IsEnum(PaymentMethod)
  method: PaymentMethod;

  @IsOptional()
  @Matches(/^\+2449\d{8}$/, { message: 'phone tem de ser um telemóvel angolano' })
  @Transform(({ value }) => normalizePhone(value))
  phone?: string;
}

@ApiTags('Pagamentos')
@Controller()
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get('payments/methods')
  methods() {
    return this.payments.methods();
  }

  @Post('orders/:id/pay')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiHeader({ name: 'X-Order-Token', required: true })
  @UseGuards(OrderAccessGuard)
  @RateLimit(20)
  pay(@Param('id') id: string, @Body() dto: PayDto, @Headers('idempotency-key') key?: string) {
    if (!key || key.length > 100) {
      throw new BusinessError('IDEMPOTENCY_KEY_REQUIRED', 'Falta o cabeçalho Idempotency-Key.', 400);
    }
    return this.payments.start(id, dto, key);
  }

  @Post('payments/webhooks/:provider')
  @HttpCode(204)
  async webhook(
    @Param('provider') provider: string,
    @Headers() headers: Record<string, unknown>,
    @RawBody() rawBody: Buffer | undefined,
  ) {
    await this.payments.webhook(provider, headers, rawBody ?? Buffer.alloc(0));
  }
}
