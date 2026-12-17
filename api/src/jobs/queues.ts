import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import { redisUrl } from '../infra/redis.service.js';
import type { OrderNotice } from '../notifications/mail.service.js';
import type { PaymentNotification } from '../payments/payment-provider.js';

export const QUEUE = 'zap';
export const queueConnection = () => ({ url: redisUrl(), maxRetriesPerRequest: null });

export type JobData = {
  'issue-ticket': { orderId: string };
  'ticket-email': { orderId: string };
  'refund-email': { paymentId: string };
  'mock-webhook': PaymentNotification;
  'order-notice': { orderId: string; notice: OrderNotice };
  'coming-soon': { movieId: string };
};

const RETRY = {
  attempts: 6,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: true,
  removeOnFail: { age: 7 * 24 * 3600 },
} as const;

@Injectable()
export class Queues implements OnModuleDestroy {
  private readonly queue = new Queue(QUEUE, { connection: queueConnection() });

  // O jobId impede que o mesmo trabalho fique duas vezes na fila.
  issueTicket(orderId: string) {
    return this.add('issue-ticket', { orderId }, { jobId: `issue-${orderId}` });
  }

  ticketEmail(orderId: string) {
    return this.add('ticket-email', { orderId }, { jobId: `ticket-email-${orderId}` });
  }

  refundEmail(paymentId: string) {
    return this.add('refund-email', { paymentId }, { jobId: `refund-email-${paymentId}` });
  }

  orderNotice(orderId: string, notice: OrderNotice) {
    return this.add('order-notice', { orderId, notice }, { jobId: `notice-${notice}-${orderId}` });
  }

  comingSoon(movieId: string) {
    return this.add('coming-soon', { movieId }, { jobId: `coming-soon-${movieId}-${Math.floor(Date.now() / 3_600_000)}` });
  }

  mockWebhook(notification: PaymentNotification, delay: number) {
    return this.add('mock-webhook', notification, { delay });
  }

  /** Um único agendamento, mesmo com vários workers. */
  async scheduleSweep(everyMs: number) {
    await this.queue.upsertJobScheduler(
      'sweep',
      { every: everyMs },
      { name: 'sweep', data: {}, opts: { removeOnComplete: true, removeOnFail: 20 } },
    );
    // Tarefas lentas que não precisam de correr a cada 2 segundos.
    await this.queue.upsertJobScheduler(
      'housekeeping',
      { every: 5 * 60_000 },
      { name: 'housekeeping', data: {}, opts: { removeOnComplete: true, removeOnFail: 20 } },
    );
  }

  private async add<K extends keyof JobData>(name: K, data: JobData[K], opts: { jobId?: string; delay?: number }) {
    await this.queue.add(name, data, { ...RETRY, ...opts });
  }

  async onModuleDestroy() {
    await this.queue.close();
  }
}
