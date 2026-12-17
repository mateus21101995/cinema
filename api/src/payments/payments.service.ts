import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import type { Order, Payment, PaymentMethod } from '@prisma/client';
import { EXCHANGE_KEY_PREFIX, ExchangeSettlement } from '../account/exchange-settlement.js';
import { BusinessError, notFound } from '../common/errors.js';
import { MINUTE_MS } from '../common/luanda.js';
import { PrismaService, type Tx } from '../infra/prisma.service.js';
import { RedisService } from '../infra/redis.service.js';
import { SettingsService } from '../infra/settings.service.js';
import { Queues } from '../jobs/queues.js';
import { OrderLifecycle } from '../orders/order-lifecycle.service.js';
import { RealtimePublisher } from '../realtime/realtime.publisher.js';
import { HoldStore } from '../seats/hold.store.js';
import type { PaymentNotification } from './payment-provider.js';
import { PaymentProviders } from './payment-providers.js';

type Outcome = 'SOLD' | 'REFUND' | 'ALREADY_PROCESSED';

/** "Fornecedor" dos valores pagos com crédito e/ou pontos da conta (sem gateway). */
export const ACCOUNT_PROVIDER = 'account';

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly holds: HoldStore,
    private readonly lifecycle: OrderLifecycle,
    private readonly realtime: RealtimePublisher,
    private readonly providers: PaymentProviders,
    private readonly queues: Queues,
    private readonly redis: RedisService,
  ) {}

  private exchangeSettlement?: ExchangeSettlement;
  /** Trocas de sessão com diferença paga ao fornecedor (account/exchange-settlement.ts). */
  get exchanges() {
    return (this.exchangeSettlement ??= new ExchangeSettlement(this.prisma, this.redis, this.holds, this.realtime, this.queues));
  }

  async methods() {
    return { methods: await this.providers.activeMethods(), simulated: this.providers.simulated };
  }

  // --- iniciar -------------------------------------------------------------

  async start(orderId: string, input: { method: PaymentMethod; phone?: string }, idempotencyKey: string) {
    const where = { orderId_idempotencyKey: { orderId, idempotencyKey } };
    const repeated = await this.prisma.payment.findUnique({ where });
    if (repeated) return view(repeated);

    const provider = this.providers.forMethod(input.method);
    if (!provider || !(await this.providers.activeMethods()).includes(input.method)) {
      throw new BusinessError('PAYMENT_METHOD_UNAVAILABLE', 'Este método de pagamento não está disponível.');
    }
    if (input.method === 'MULTICAIXA_EXPRESS' && !input.phone) {
      throw new BusinessError('PHONE_REQUIRED', 'Indica o telemóvel associado ao Multicaixa Express.');
    }

    const order = await this.prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: { session: true } });
    const { holdUntil, expiresAt } = await this.deadlines(order, order.session.startsAt, input.method);
    if (order.status === 'PENDING' && !(await this.holds.extend(order.holdId, holdUntil))) throw this.holdExpired();

    const started = await this.prisma.$transaction(async (tx) => {
      const current = await this.lockOrder(tx, orderId);
      const same = await tx.payment.findUnique({ where });
      if (same) return { payment: same, repeated: true };
      if (current.status === 'AWAITING_PAYMENT') {
        throw new BusinessError('PAYMENT_IN_PROGRESS', 'Já há um pagamento em curso para este pedido.', HttpStatus.CONFLICT);
      }
      if (current.status !== 'PENDING' || current.reservation) {
        throw new BusinessError('ORDER_NOT_PAYABLE', 'Este pedido já não pode ser pago.', HttpStatus.CONFLICT);
      }
      if (current.holdExpiresAt <= new Date()) throw this.holdExpired();
      await tx.order.update({
        where: { id: orderId },
        data: { status: 'AWAITING_PAYMENT', holdExpiresAt: holdUntil },
      });
      const payment = await tx.payment.create({
        // O crédito da conta já foi descontado ao criar o pedido.
        data: { orderId, method: input.method, amount: current.total - current.creditUsed, provider: provider.key, idempotencyKey, expiresAt },
      });
      return { payment, repeated: false };
    });
    if (started.repeated) return view(started.payment);

    const { payment } = started;
    try {
      const created = await provider.createPayment(order, payment, { phone: input.phone, expiresAt });
      const updated = await this.prisma.payment.update({
        where: { id: payment.id },
        data: {
          status: 'PENDING',
          providerRef: created.providerRef,
          expiresAt: created.expiresAt,
          instructions: created.instructions,
          checkedAt: new Date(),
        },
      });
      await this.realtime.order(orderId, 'payment.pending');
      if (created.instructions) await this.queues.orderNotice(orderId, 'reference'); // cap. 3.6
      return view(updated);
    } catch (error) {
      this.logger.error(`Falha ao criar o pagamento ${payment.id}`, error instanceof Error ? error.stack : error);
      await this.fail(payment.id, 'FAILED');
      throw new BusinessError(
        'PAYMENT_PROVIDER_ERROR',
        'Não foi possível contactar o serviço de pagamento. Tenta de novo.',
        HttpStatus.BAD_GATEWAY,
      );
    }
  }

  /** RN-16 e RN-34: até quando se guardam os lugares e se espera pelo pagamento. */
  private async deadlines(order: Order, startsAt: Date, method: PaymentMethod) {
    const now = Date.now();
    if (method === 'MULTICAIXA_REFERENCE') {
      const minutes = await this.settings.get('hold.referenceMinutes');
      const closeBefore = await this.settings.get('hold.referenceCloseBeforeMinutes');
      const until = new Date(Math.min(now + minutes * MINUTE_MS, startsAt.getTime() - closeBefore * MINUTE_MS));
      if (until.getTime() <= now) {
        throw new BusinessError('REFERENCE_TOO_LATE', 'Já não há tempo para pagar por referência antes desta sessão.');
      }
      return { holdUntil: until > order.holdExpiresAt ? until : order.holdExpiresAt, expiresAt: until };
    }
    const extension = await this.settings.get('hold.expressExtensionMinutes');
    const timeout = await this.settings.get('payments.expressTimeoutSeconds');
    return {
      holdUntil: new Date(order.holdExpiresAt.getTime() + extension * MINUTE_MS),
      expiresAt: new Date(now + timeout * 1000),
    };
  }

  // --- resultado -----------------------------------------------------------

  async webhook(providerKey: string, headers: Record<string, unknown>, rawBody: Buffer) {
    const provider = this.providers.byKey(providerKey);
    if (!provider) throw notFound('Fornecedor');
    if (!provider.verifyWebhook(headers, rawBody)) {
      throw new BusinessError('INVALID_SIGNATURE', 'Assinatura inválida.', HttpStatus.UNAUTHORIZED);
    }
    await this.settle(provider.parseWebhook(JSON.parse(rawBody.toString())));
  }

  async settle({ providerRef, status, amount }: PaymentNotification) {
    const payment = await this.prisma.payment.findUnique({ where: { providerRef } });
    if (!payment) throw notFound('Pagamento');
    if (status === 'FAILED') {
      await this.fail(payment.id, 'FAILED');
      return;
    }
    if (amount !== payment.amount) {
      this.logger.error(`Valor diferente no pagamento ${payment.id}: esperado ${payment.amount}, recebido ${amount}`);
      throw new BusinessError('AMOUNT_MISMATCH', 'O valor recebido não corresponde ao pedido.');
    }
    await this.succeed(payment.id);
  }

  /**
   * RN-31 a RN-33. Pode ser chamado várias vezes para o mesmo pagamento: tudo o que
   * conta acontece numa transacção, com o pedido bloqueado.
   */
  async succeed(paymentId: string): Promise<Outcome> {
    const payment = await this.prisma.payment.findUniqueOrThrow({
      where: { id: paymentId },
      include: { order: { include: { items: true } } },
    });
    if (isSettled(payment)) return 'ALREADY_PROCESSED';
    if (payment.idempotencyKey.startsWith(EXCHANGE_KEY_PREFIX)) return this.exchanges.settle(paymentId);
    const { order } = payment;
    const seatIds = order.items.map((i) => i.seatId).sort(); // mesma ordem em todas as vendas: sem deadlocks

    const claimed = await this.holds.claim(order.holdId, order.sessionId, seatIds);
    const outcome = await this.prisma.$transaction(async (tx): Promise<Outcome> => {
      const { status } = await this.lockOrder(tx, order.id);
      const current = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
      if (isSettled(current)) return 'ALREADY_PROCESSED';

      const confirmedAt = new Date();
      const refund = () =>
        tx.payment.update({ where: { id: paymentId }, data: { status: 'REFUND_PENDING', confirmedAt, checkedAt: null } });

      // Outro pagamento já resolveu este pedido: este é devolvido.
      if (['PAID', 'ISSUED', 'REFUNDED', 'PARTIALLY_REFUNDED'].includes(status)) {
        await refund();
        return 'REFUND';
      }

      const session = await tx.session.findUniqueOrThrow({ where: { id: order.sessionId } });
      const active = status === 'PENDING' || status === 'AWAITING_PAYMENT';
      // Um pedido que expirou já devolveu os pontos e o crédito usados: não é emitido, o pagamento é devolvido.
      const accountFundsReturned = !active && (order.pointsUsed > 0 || order.creditUsed > 0);
      const sellable =
        claimed && !accountFundsReturned && (session.status === 'PUBLISHED' || session.status === 'SOLD_OUT');
      const sold = sellable
        ? await tx.soldSeat.createMany({
            data: seatIds.map((seatId) => ({ sessionId: order.sessionId, seatId, orderId: order.id })),
            skipDuplicates: true,
          })
        : { count: 0 };

      if (sold.count !== seatIds.length) {
        await tx.soldSeat.deleteMany({ where: { orderId: order.id } });
        if (active) await this.lifecycle.closeUnpaid(tx, order.id, status, 'CANCELLED');
        else await tx.order.update({ where: { id: order.id }, data: { status: 'CANCELLED' } });
        await refund();
        return 'REFUND';
      }

      // Um pedido que já tinha expirado devolveu o stock: volta a ocupá-lo.
      if (!active) await this.lifecycle.adjustResources(tx, order.id, 1);
      await tx.order.update({ where: { id: order.id }, data: { status: 'PAID', paidAt: confirmedAt } });
      await tx.payment.update({ where: { id: paymentId }, data: { status: 'SUCCEEDED', confirmedAt } });
      await this.markIfSoldOut(tx, order.sessionId);
      return 'SOLD';
    });

    if (outcome === 'SOLD') {
      await this.holds.release(order.holdId, order.sessionId, seatIds);
      await this.realtime.session(order.sessionId, 'seats.sold', seatIds);
      await this.realtime.order(order.id, 'payment.succeeded');
      await this.queues.issueTicket(order.id);
      await this.publishSale(order, payment);
    } else if (outcome === 'REFUND') {
      this.logger.warn(`Pagamento ${paymentId} confirmado sem lugares para vender: vai ser reembolsado.`);
      const { status } = await this.prisma.order.findUniqueOrThrow({ where: { id: order.id } });
      if (status === 'CANCELLED') await this.lifecycle.releaseSeats(order);
    }
    return outcome;
  }

  /** RN-34 e RN-35 */
  async fail(paymentId: string, to: 'FAILED' | 'EXPIRED') {
    const max = await this.settings.get('payments.maxFailures');
    const { order } = await this.prisma.payment.findUniqueOrThrow({
      where: { id: paymentId },
      include: { order: true },
    });

    const result = await this.prisma.$transaction(async (tx) => {
      const { status } = await this.lockOrder(tx, order.id);
      const { count } = await tx.payment.updateMany({
        where: { id: paymentId, status: { in: ['CREATED', 'PENDING'] } },
        data: { status: to },
      });
      if (!count || status !== 'AWAITING_PAYMENT') return 'IGNORED';
      // Conta por reserva: criar outro pedido para os mesmos lugares não repõe as tentativas.
      const failures = await tx.payment.count({
        where: { order: { holdId: order.holdId }, status: { in: ['FAILED', 'EXPIRED'] } },
      });
      if (failures >= max) {
        await this.lifecycle.closeUnpaid(tx, order.id, 'AWAITING_PAYMENT', 'FAILED');
        return 'CLOSED';
      }
      await tx.order.update({ where: { id: order.id }, data: { status: 'PENDING' } });
      return 'RETRY';
    });

    if (result === 'IGNORED') return;
    await this.realtime.order(order.id, 'payment.failed');
    if (result === 'CLOSED') await this.lifecycle.releaseSeats(order);
  }

  /** Consulta o fornecedor, para o caso de o webhook não chegar (cap. 10.2). */
  async poll(payment: Payment) {
    const provider = this.providers.byKey(payment.provider);
    if (!provider || !payment.providerRef) return;
    await this.prisma.payment.update({ where: { id: payment.id }, data: { checkedAt: new Date() } });
    const status = await provider.getStatus(payment.providerRef);
    if (status === 'SUCCEEDED') await this.succeed(payment.id);
    else if (status === 'FAILED') await this.fail(payment.id, 'FAILED');
    else if (payment.expiresAt && payment.expiresAt <= new Date()) await this.fail(payment.id, 'EXPIRED');
  }

  async refund(payment: Payment) {
    if (payment.provider === ACCOUNT_PROVIDER) {
      // O crédito e os pontos voltaram à conta ao fechar o pedido (OrderLifecycle.closeUnpaid).
      await this.prisma.payment.updateMany({ where: { id: payment.id, status: 'REFUND_PENDING' }, data: { status: 'REFUNDED' } });
      return;
    }
    const provider = this.providers.byKey(payment.provider);
    if (!provider) throw new Error(`Sem fornecedor "${payment.provider}" para reembolsar ${payment.id}`);
    await this.prisma.payment.update({ where: { id: payment.id }, data: { checkedAt: new Date() } });
    await provider.refund(payment, payment.amount);
    const { count } = await this.prisma.payment.updateMany({
      where: { id: payment.id, status: 'REFUND_PENDING' },
      data: { status: 'REFUNDED' },
    });
    if (count) await this.queues.refundEmail(payment.id);
  }

  /** Cap. 9.5: actualiza o painel do backoffice (admin:{cinemaId}) em tempo real. Nunca faz falhar a venda. */
  private async publishSale(order: Order & { items: unknown[] }, payment: Payment) {
    try {
      const session = await this.prisma.session.findUniqueOrThrow({
        where: { id: order.sessionId },
        select: { room: { select: { cinemaId: true } } },
      });
      await this.realtime.cinema('admin', session.room.cinemaId, 'sale.created', {
        orderId: order.id,
        code: order.code,
        sessionId: order.sessionId,
        channel: order.channel,
        method: payment.method,
        total: order.total,
        tickets: order.items.length,
      });
    } catch (error) {
      this.logger.warn(`Aviso sale.created não publicado para ${order.id}: ${String(error)}`);
    }
  }

  private async lockOrder(tx: Tx, id: string): Promise<Order> {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${id} FOR UPDATE`;
    return tx.order.findUniqueOrThrow({ where: { id } });
  }

  /** RN-05 */
  private async markIfSoldOut(tx: Tx, sessionId: string) {
    const { roomId } = await tx.session.findUniqueOrThrow({ where: { id: sessionId }, select: { roomId: true } });
    const capacity = await tx.seat.count({ where: { roomId, kind: { not: 'BLOCKED' } } });
    const sold = await tx.soldSeat.count({ where: { sessionId } });
    if (sold >= capacity) {
      await tx.session.updateMany({ where: { id: sessionId, status: 'PUBLISHED' }, data: { status: 'SOLD_OUT' } });
    }
  }

  private holdExpired() {
    return new BusinessError('HOLD_EXPIRED', 'A reserva dos lugares expirou. Escolhe de novo.', HttpStatus.GONE);
  }
}

const isSettled = (p: Payment) => ['SUCCEEDED', 'REFUND_PENDING', 'REFUNDED'].includes(p.status);

const view = (p: Payment) => ({
  id: p.id,
  method: p.method,
  status: p.status,
  expiresAt: p.expiresAt,
  instructions: p.instructions,
});
