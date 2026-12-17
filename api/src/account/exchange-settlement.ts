import { HttpStatus } from '@nestjs/common';
import type { TicketType } from '@prisma/client';
import { BusinessError } from '../common/errors.js';
import { MINUTE_MS } from '../common/luanda.js';
import type { PrismaService, Tx } from '../infra/prisma.service.js';
import type { RedisService } from '../infra/redis.service.js';
import type { Queues } from '../jobs/queues.js';
import { stockDay } from '../orders/order-lifecycle.service.js';
import type { RealtimePublisher } from '../realtime/realtime.publisher.js';
import type { HoldStore } from '../seats/hold.store.js';

/** Chave de idempotência dos pagamentos da diferença de uma troca (PaymentsService encaminha-os para aqui). */
export const EXCHANGE_KEY_PREFIX = 'exchange:';

/**
 * Troca de sessão calculada no momento do pedido (RN-26: o preço fica fixado nesse momento).
 * Todos os valores em Kz.
 */
export interface ExchangePlan {
  orderId: string;
  userId: string;
  sessionId: string;
  holdId: string;
  items: { seatId: string; ticketType: TicketType; price: number }[];
  subtotal: number;
  discount: number;
  pointsDiscount: number;
  total: number;
  /** RN-41: nova sessão mais cara, diferença a pagar. */
  extra: number;
  /** RN-41: nova sessão mais barata, diferença que fica em crédito. */
  creditBack: number;
  paidWith: 'NONE' | 'CREDIT' | 'PROVIDER';
}

const stateKey = (paymentId: string) => `exchange:payment:${paymentId}`;
const SETTLED = ['SUCCEEDED', 'REFUND_PENDING', 'REFUNDED'] as const;

/** O pagamento chegou mas a troca já não é possível: o valor é devolvido. */
class NotExchangeable extends Error {}

/**
 * Aplica trocas de sessão (RN-40, RN-41, RN-44, RN-52). Não é um provider Nest: é criado pelo
 * AccountExchangeService (API) e pelo PaymentsService (API e worker, quando o pagamento da
 * diferença é confirmado), com os serviços que ambos já têm.
 */
export class ExchangeSettlement {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly holds: HoldStore,
    private readonly realtime: RealtimePublisher,
    private readonly queues: Queues,
  ) {}

  async saveState(paymentId: string, plan: ExchangePlan, until: Date) {
    const seconds = Math.max(60, Math.ceil((until.getTime() - Date.now()) / 1000) + 24 * 3600);
    await this.redis.client.set(stateKey(paymentId), JSON.stringify(plan), 'EX', seconds);
  }

  async loadState(paymentId: string): Promise<ExchangePlan | null> {
    const raw = await this.redis.client.get(stateKey(paymentId));
    return raw ? (JSON.parse(raw) as ExchangePlan) : null;
  }

  /** Troca sem pagamento ao fornecedor (mesmo preço, mais barata ou paga com crédito). */
  async run(plan: ExchangePlan) {
    const seatIds = plan.items.map((i) => i.seatId).sort();
    if (!(await this.holds.claim(plan.holdId, plan.sessionId, seatIds))) throw seatTaken();
    const moved = await this.prisma.$transaction((tx) => this.apply(tx, plan));
    await this.after(plan, moved);
  }

  /** Chamado por PaymentsService.succeed para os pagamentos da diferença. Repetível. */
  async settle(paymentId: string): Promise<'SOLD' | 'REFUND' | 'ALREADY_PROCESSED'> {
    const payment = await this.prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
    if ((SETTLED as readonly string[]).includes(payment.status)) return 'ALREADY_PROCESSED';
    const plan = await this.loadState(paymentId);
    const claimed = plan ? await this.holds.claim(plan.holdId, plan.sessionId, plan.items.map((i) => i.seatId).sort()) : false;
    const confirmedAt = new Date();
    try {
      const moved = await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.payment.updateMany({
          where: { id: paymentId, status: { notIn: [...SETTLED] } },
          data: { status: 'SUCCEEDED', confirmedAt },
        });
        if (!count) return null;
        if (!plan || !claimed) throw new NotExchangeable();
        return this.apply(tx, plan);
      });
      if (!moved) return 'ALREADY_PROCESSED';
      await this.after(plan!, moved);
      return 'SOLD';
    } catch (error) {
      if (!(error instanceof NotExchangeable) && !(error instanceof BusinessError)) throw error;
      const { count } = await this.prisma.payment.updateMany({
        where: { id: paymentId, status: { notIn: [...SETTLED] } },
        data: { status: 'REFUND_PENDING', confirmedAt, checkedAt: null },
      });
      if (plan) await this.holds.release(plan.holdId, plan.sessionId, plan.items.map((i) => i.seatId));
      return count ? 'REFUND' : 'ALREADY_PROCESSED';
    }
  }

  /**
   * Muda a sessão, os lugares e os valores do pedido numa transacção. A chave primária de
   * SoldSeat garante que o lugar novo não é vendido duas vezes.
   */
  async apply(tx: Tx, plan: ExchangePlan) {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${plan.orderId} FOR UPDATE`;
    const order = await tx.order.findUniqueOrThrow({
      where: { id: plan.orderId },
      include: { items: true, snacks: { orderBy: { snackId: 'asc' } }, session: true },
    });
    assertExchangeable(order, plan.userId);

    const session = await tx.session.findUniqueOrThrow({ where: { id: plan.sessionId } });
    if (session.status !== 'PUBLISHED' && session.status !== 'SOLD_OUT') throw seatTaken();

    const oldSeatIds = order.items.map((i) => i.seatId);
    await tx.soldSeat.deleteMany({ where: { orderId: order.id } });
    await tx.orderItem.deleteMany({ where: { orderId: order.id } });
    const sold = await tx.soldSeat.createMany({
      data: plan.items.map((i) => ({ sessionId: plan.sessionId, seatId: i.seatId, orderId: order.id })),
      skipDuplicates: true,
    });
    if (sold.count !== plan.items.length) throw seatTaken();
    await tx.orderItem.createMany({ data: plan.items.map((i) => ({ orderId: order.id, ...i })) });

    // RN-61: os snacks passam para o stock do dia da nova sessão.
    const [from, to] = [stockDay(order.session.startsAt), stockDay(session.startsAt)];
    if (from.getTime() !== to.getTime()) {
      for (const { snackId, quantity } of order.snacks) {
        await tx.snackUsage.update({ where: { snackId_day: { snackId, day: from } }, data: { used: { decrement: quantity } } });
        await tx.$executeRaw`
          INSERT INTO "SnackUsage" ("snackId", "day", "used") VALUES (${snackId}, ${to}::date, 0) ON CONFLICT DO NOTHING`;
        const updated = await tx.$executeRaw`
          UPDATE "SnackUsage" u SET "used" = u."used" + ${quantity} FROM "Snack" s
          WHERE u."snackId" = ${snackId} AND u."day" = ${to}::date AND s.id = u."snackId"
            AND (s."dailyStock" IS NULL OR u."used" + ${quantity} <= s."dailyStock")`;
        if (!updated) {
          throw new BusinessError('SNACK_OUT_OF_STOCK', 'Um dos teus snacks está esgotado no dia da nova sessão.', HttpStatus.CONFLICT);
        }
      }
    }

    let creditUsed = order.creditUsed;
    if (plan.paidWith === 'CREDIT' && plan.extra > 0) {
      const taken = await tx.user.updateMany({
        where: { id: plan.userId, credit: { gte: plan.extra } },
        data: { credit: { decrement: plan.extra } },
      });
      if (!taken.count) throw new BusinessError('NOT_ENOUGH_CREDIT', 'Não tens crédito suficiente para pagar a diferença.');
      creditUsed += plan.extra;
    }
    if (plan.creditBack > 0) {
      await tx.user.update({ where: { id: plan.userId }, data: { credit: { increment: plan.creditBack } } });
      await tx.refund.create({
        data: {
          orderId: order.id,
          amount: plan.creditBack,
          destination: 'ACCOUNT_CREDIT',
          status: 'DONE',
          reason: 'Troca de sessão: diferença em crédito (RN-41)',
          requestedBy: plan.userId,
          processedAt: new Date(),
        },
      });
      creditUsed = Math.min(creditUsed, plan.total);
    }

    await tx.session.updateMany({ where: { id: order.sessionId, status: 'SOLD_OUT' }, data: { status: 'PUBLISHED' } });
    await markIfSoldOut(tx, plan.sessionId);
    await tx.order.update({
      where: { id: order.id },
      data: {
        sessionId: plan.sessionId,
        holdId: plan.holdId,
        subtotal: plan.subtotal,
        discount: plan.discount,
        pointsDiscount: plan.pointsDiscount,
        total: plan.total,
        creditUsed,
        exchangeCount: { increment: 1 },
        exchangedAt: new Date(),
        qrVersion: { increment: 1 }, // RN-52: o QR anterior deixa de valer
        ticketEmailedAt: null,
        remindedAt: null,
      },
    });
    return { oldSessionId: order.sessionId, oldSeatIds };
  }

  /** Lugares em tempo real e novo bilhete por email. */
  private async after(plan: ExchangePlan, moved: { oldSessionId: string; oldSeatIds: string[] }) {
    const seatIds = plan.items.map((i) => i.seatId);
    await this.holds.release(plan.holdId, plan.sessionId, seatIds);
    await this.realtime.session(plan.sessionId, 'seats.sold', seatIds);
    await this.realtime.session(moved.oldSessionId, 'seats.released', moved.oldSeatIds);
    await this.realtime.order(plan.orderId, 'ticket.issued');
    await this.queues.ticketEmail(plan.orderId);
  }
}

/** RN-40 (uma vez por pedido) e RN-44 (bilhetes já usados). O prazo é verificado ao pedir a troca. */
export function assertExchangeable(
  order: { userId: string | null; status: string; exchangeCount: number; items: { admittedAt: Date | null }[] },
  userId: string,
) {
  if (order.userId !== userId) throw new BusinessError('NOT_FOUND', 'Pedido não encontrado.', HttpStatus.NOT_FOUND);
  if (order.items.some((i) => i.admittedAt)) {
    throw new BusinessError('ALREADY_USED', 'Bilhetes já usados à entrada não podem ser trocados.');
  }
  if (order.status !== 'ISSUED' && order.status !== 'PAID') {
    throw new BusinessError('NOT_EXCHANGEABLE', 'Este pedido já não pode ser trocado.');
  }
  if (order.exchangeCount > 0) throw new BusinessError('ALREADY_EXCHANGED', 'Este pedido já foi trocado uma vez.');
}

/** Prazo de troca (RN-40), em ms. */
export const exchangeDeadline = (startsAt: Date, minutesBefore: number) => new Date(startsAt.getTime() - minutesBefore * MINUTE_MS);

const seatTaken = () =>
  new BusinessError('SEAT_TAKEN', 'Um dos lugares novos já não está livre. Escolhe outros.', HttpStatus.CONFLICT);

/** RN-05 */
async function markIfSoldOut(tx: Tx, sessionId: string) {
  const { roomId } = await tx.session.findUniqueOrThrow({ where: { id: sessionId }, select: { roomId: true } });
  const capacity = await tx.seat.count({ where: { roomId, kind: { not: 'BLOCKED' } } });
  const sold = await tx.soldSeat.count({ where: { sessionId } });
  if (sold >= capacity) {
    await tx.session.updateMany({ where: { id: sessionId, status: 'PUBLISHED' }, data: { status: 'SOLD_OUT' } });
  }
}
