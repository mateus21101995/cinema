import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../infra/prisma.service.js';
import { SettingsService } from '../infra/settings.service.js';
import { PointsService } from '../loyalty/points.service.js';
import { MailService } from '../notifications/mail.service.js';
import { RefundsService } from '../refunds/refunds.service.js';
import { OrderLifecycle } from '../orders/order-lifecycle.service.js';
import { MockProvider } from '../payments/mock.provider.js';
import type { PaymentNotification } from '../payments/payment-provider.js';
import { PaymentsService } from '../payments/payments.service.js';
import { RealtimePublisher } from '../realtime/realtime.publisher.js';
import { Queues } from './queues.js';

const ago = (ms: number) => new Date(Date.now() - ms);

@Injectable()
export class JobsService {
  private readonly logger = new Logger(JobsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly lifecycle: OrderLifecycle,
    private readonly payments: PaymentsService,
    private readonly mock: MockProvider,
    private readonly mail: MailService,
    private readonly realtime: RealtimePublisher,
    private readonly queues: Queues,
    private readonly refunds: RefundsService,
    private readonly points: PointsService,
    private readonly settings: SettingsService,
  ) {}

  handle(job: { name: string; data: any }): Promise<void> {
    switch (job.name) {
      case 'sweep':
        return this.sweep();
      case 'issue-ticket':
        return this.issueTicket(job.data.orderId);
      case 'ticket-email':
        return this.mail.sendTicket(job.data.orderId);
      case 'refund-email':
        return this.mail.sendRefund(job.data.paymentId);
      case 'mock-webhook':
        return this.deliverMockWebhook(job.data);
      case 'order-notice':
        return this.mail.sendOrderNotice(job.data.orderId, job.data.notice);
      case 'coming-soon':
        return this.mail.sendComingSoon(job.data.movieId);
      case 'housekeeping':
        return this.housekeeping();
      default:
        throw new Error(`Tarefa desconhecida: ${job.name}`);
    }
  }

  async issueTicket(orderId: string) {
    const { count } = await this.prisma.order.updateMany({
      where: { id: orderId, status: 'PAID' },
      data: { status: 'ISSUED' },
    });
    if (!count) return;
    await this.queues.ticketEmail(orderId);
    await this.realtime.order(orderId, 'ticket.issued');
  }

  private deliverMockWebhook(notification: PaymentNotification) {
    const body = Buffer.from(JSON.stringify(notification));
    return this.payments.webhook('mock', { 'x-mock-signature': this.mock.sign(body) }, body);
  }

  /**
   * Corre de poucos em poucos segundos e faz avançar tudo o que depende do tempo.
   * Também retoma o que ficou a meio se um processo tiver parado. Cada passo é
   * condicional ao estado na base de dados, por isso repetir é inofensivo.
   */
  async sweep() {
    const expired = await this.prisma.order.findMany({
      where: { status: 'PENDING', holdExpiresAt: { lte: new Date() } },
      take: 200,
    });
    await this.each('expirar o pedido', expired, async (order) => {
      const closed = await this.prisma.$transaction((tx) =>
        this.lifecycle.closeUnpaid(tx, order.id, 'PENDING', 'EXPIRED'),
      );
      if (closed) await this.lifecycle.releaseSeats(order);
    });

    const waiting = await this.prisma.payment.findMany({
      where: {
        status: 'PENDING',
        OR: [{ checkedAt: { lte: ago(10_000) } }, { expiresAt: { lte: new Date() } }],
      },
      take: 100,
    });
    await this.each('consultar o pagamento', waiting, (payment) => this.payments.poll(payment));

    const stuck = await this.prisma.payment.findMany({
      where: { status: 'CREATED', createdAt: { lte: ago(120_000) } },
      take: 100,
    });
    await this.each('fechar o pagamento', stuck, (payment) => this.payments.fail(payment.id, 'FAILED'));

    const refunds = await this.prisma.payment.findMany({
      where: { status: 'REFUND_PENDING', OR: [{ checkedAt: null }, { checkedAt: { lte: ago(60_000) } }] },
      take: 50,
    });
    await this.each('reembolsar o pagamento', refunds, (payment) => this.payments.refund(payment));
    await this.refunds.processApproved();

    const unissued = await this.prisma.order.findMany({
      where: { status: 'PAID', paidAt: { lte: ago(15_000) } },
      take: 100,
    });
    await this.each('emitir o bilhete', unissued, (order) => this.issueTicket(order.id));

    await this.prisma.session.updateMany({
      where: { status: { in: ['PUBLISHED', 'SOLD_OUT'] }, endsAt: { lte: new Date() } },
      data: { status: 'FINISHED' },
    });
  }

  /** Lembretes, avisos de estreia e validade dos pontos. */
  async housekeeping() {
    // Cap. 3.6: lembrete 3 horas antes da sessão.
    const hours = await this.settings.get('reminder.hoursBefore');
    const soon = await this.prisma.order.findMany({
      where: {
        status: 'ISSUED',
        remindedAt: null,
        session: { startsAt: { gt: new Date(), lte: new Date(Date.now() + hours * 3_600_000) } },
      },
      select: { id: true },
      take: 500,
    });
    await this.each('enviar o lembrete', soon, (o) => this.queues.orderNotice(o.id, 'reminder'));

    // "Avisar-me": filmes com pedidos de aviso que já têm sessões à venda.
    const opened = await this.prisma.movie.findMany({
      where: {
        alerts: { some: { notifiedAt: null } },
        sessions: { some: { status: 'PUBLISHED', startsAt: { gt: new Date() } } },
      },
      select: { id: true },
    });
    await this.each('avisar a estreia', opened, (m) => this.queues.comingSoon(m.id));

    await this.points.expire();
  }

  /** Uma falha num elemento não impede os restantes. */
  private async each<T extends { id: string }>(step: string, items: T[], run: (item: T) => Promise<unknown>) {
    for (const item of items) {
      try {
        await run(item);
      } catch (error) {
        this.logger.error(`Falha ao ${step} ${item.id}`, error instanceof Error ? error.stack : error);
      }
    }
  }
}
