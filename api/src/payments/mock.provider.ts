import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type { Order, Payment, PaymentMethod } from '@prisma/client';
import { requireSecret } from '../common/env.js';
import { RedisService } from '../infra/redis.service.js';
import { Queues } from '../jobs/queues.js';
import type { CreatedPayment, PaymentNotification, PaymentProvider } from './payment-provider.js';

const DECISION_MS = 5_000;
const key = (ref: string) => `mock-payment:${ref}`;

/**
 * Simulador (cap. 10.3): decide ao fim de 5 segundos e avisa por um webhook
 * assinado, como um gateway real. Recusa se o telemóvel terminar em 000.
 */
@Injectable()
export class MockProvider implements PaymentProvider {
  readonly key = 'mock';
  readonly methods: readonly PaymentMethod[] = ['MULTICAIXA_EXPRESS', 'MULTICAIXA_REFERENCE'];
  private readonly logger = new Logger(MockProvider.name);

  constructor(
    private readonly redis: RedisService,
    private readonly queues: Queues,
  ) {}

  async createPayment(
    _order: Order,
    payment: Payment,
    input: { phone?: string; expiresAt: Date },
  ): Promise<CreatedPayment> {
    const providerRef = `mock_${randomUUID()}`;
    const notification: PaymentNotification = {
      providerRef,
      status: input.phone?.endsWith('000') ? 'FAILED' : 'SUCCEEDED',
      amount: payment.amount,
    };
    await this.redis.client.set(
      key(providerRef),
      JSON.stringify({ ...notification, decidesAt: Date.now() + DECISION_MS }),
      'EX',
      86_400,
    );
    await this.queues.mockWebhook(notification, DECISION_MS);
    return {
      providerRef,
      expiresAt: input.expiresAt,
      instructions:
        payment.method === 'MULTICAIXA_REFERENCE'
          ? { entity: '00000', reference: String(randomInt(1e8, 1e9)) }
          : undefined,
    };
  }

  sign(rawBody: Buffer) {
    return createHmac('sha256', requireSecret('TICKET_SIGNING_SECRET'))
      .update('mock-webhook:')
      .update(rawBody)
      .digest('hex');
  }

  verifyWebhook(headers: Record<string, unknown>, rawBody: Buffer): boolean {
    const given = Buffer.from(String(headers['x-mock-signature'] ?? ''));
    const expected = Buffer.from(this.sign(rawBody));
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  parseWebhook(body: unknown): PaymentNotification {
    return body as PaymentNotification;
  }

  async getStatus(providerRef: string) {
    const raw = await this.redis.client.get(key(providerRef));
    if (!raw) return 'FAILED';
    const { status, decidesAt } = JSON.parse(raw) as { status: 'SUCCEEDED' | 'FAILED'; decidesAt: number };
    return Date.now() < decidesAt ? 'PENDING' : status;
  }

  async refund(payment: Payment, amount: number) {
    this.logger.log(`Reembolso simulado de ${amount} Kz (${payment.providerRef})`);
  }
}
