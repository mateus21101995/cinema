import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import type { Order, Payment, Refund, RefundDestination } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import type { Principal } from '../auth/principal.js';
import { BusinessError, notFound } from '../common/errors.js';
import { MINUTE_MS } from '../common/luanda.js';
import { PrismaService, Tx } from '../infra/prisma.service.js';
import { SettingsService } from '../infra/settings.service.js';
import { Queues } from '../jobs/queues.js';
import { PointsService } from '../loyalty/points.service.js';
import { OrderLifecycle } from '../orders/order-lifecycle.service.js';
import { PaymentProviders } from '../payments/payment-providers.js';
import { RealtimePublisher } from '../realtime/realtime.publisher.js';

/** Fornecedor dos pagamentos feitos na bilheteira (dinheiro, TPA): o reembolso é entregue ao balcão. */
export const BOX_OFFICE_PROVIDER = 'box-office';

type Mode =
  /** RN-42, RN-43, RN-44: o cliente cancela. A taxa de serviço não é devolvida. */
  | { kind: 'CUSTOMER'; userId: string }
  /** RN-46: funcionário, com motivo; acima do limite precisa de um gestor. */
  | { kind: 'STAFF'; actor: Principal; amount?: number; destination?: RefundDestination }
  /** RN-45: o cinema cancelou a sessão. Devolve tudo, incluindo taxa e snacks. */
  | { kind: 'SESSION_CANCELLED'; actor: Principal | null };

const APPROVERS = ['MANAGER', 'ADMIN'];

/**
 * Cancelamento de pedidos pagos e respectivo reembolso. Um pedido cancelado deixa de
 * dar entrada (o QR muda de versão), liberta os lugares e devolve o dinheiro:
 * a parte paga ao fornecedor volta pelo mesmo método (no worker), a parte paga com
 * crédito volta ao crédito, e os pontos são acertados (RN-72).
 */
@Injectable()
export class RefundsService {
  private readonly logger = new Logger(RefundsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly points: PointsService,
    private readonly lifecycle: OrderLifecycle,
    private readonly providers: PaymentProviders,
    private readonly realtime: RealtimePublisher,
    private readonly audit: AuditService,
    private readonly queues: Queues,
  ) {}

  /** Devolve o reembolso criado, ou null quando o pedido ficou à espera de aprovação. */
  async cancelOrder(orderId: string, reason: string, mode: Mode) {
    const result = await this.prisma.$transaction(async (tx) => {
      const order = await this.lock(tx, orderId);
      if (order.status !== 'ISSUED' && order.status !== 'PAID') {
        throw new BusinessError('NOT_CANCELLABLE', 'Este pedido não está pago ou já foi cancelado.');
      }
      const session = await tx.session.findUniqueOrThrow({ where: { id: order.sessionId } });
      const admitted = await tx.orderItem.count({ where: { orderId, admittedAt: { not: null } } });

      let amount = order.total;
      let destination: RefundDestination = 'ORIGINAL_METHOD';
      if (mode.kind === 'CUSTOMER') {
        if (order.userId !== mode.userId) throw notFound('Pedido');
        if (admitted) throw new BusinessError('ALREADY_USED', 'Bilhetes já usados à entrada não podem ser cancelados.'); // RN-44
        const until = await this.settings.get('cancel.untilMinutesBefore');
        if (Date.now() > session.startsAt.getTime() - until * MINUTE_MS) {
          throw new BusinessError('TOO_LATE', `Só é possível cancelar até ${until / 60} horas antes da sessão.`); // RN-42
        }
        amount = order.total - order.serviceFee; // RN-43
        destination = (await this.settings.get('cancel.destination')) === 'ORIGINAL_METHOD' ? 'ORIGINAL_METHOD' : 'ACCOUNT_CREDIT';
      } else if (mode.kind === 'STAFF') {
        if (admitted) throw new BusinessError('ALREADY_USED', 'Bilhetes já usados à entrada não podem ser reembolsados.'); // RN-44
        if (!reason.trim()) throw new BusinessError('REASON_REQUIRED', 'Indica o motivo.'); // RN-46
        amount = mode.amount ?? order.total;
        destination = mode.destination ?? 'ORIGINAL_METHOD';
        if (amount < 0 || amount > order.total) throw new BusinessError('INVALID_AMOUNT', 'Valor de reembolso inválido.');
        const limit = await this.settings.get('refunds.approvalAboveKz');
        if (amount > limit && !APPROVERS.includes(mode.actor.role)) {
          const pending = await tx.refund.findFirst({ where: { orderId, status: 'PENDING_APPROVAL' } });
          if (pending) throw new BusinessError('APPROVAL_PENDING', 'Já há um pedido de reembolso à espera de aprovação.', HttpStatus.CONFLICT);
          const refund = await tx.refund.create({
            data: { orderId, amount, destination, reason, status: 'PENDING_APPROVAL', requestedBy: mode.actor.id },
          });
          await this.audit.log(mode.actor, { action: 'refund.requested', entity: 'Order', entityId: orderId, after: { amount, destination }, reason }, tx);
          return { refund, pending: true as const, order };
        }
      }
      if (destination === 'ACCOUNT_CREDIT' && !order.userId) destination = 'ORIGINAL_METHOD';

      const actorId = mode.kind === 'CUSTOMER' ? mode.userId : mode.kind === 'STAFF' ? mode.actor.id : mode.actor?.id;
      const refund = await this.execute(tx, order, { amount, destination, reason, actorId: actorId ?? null, status: mode.kind === 'CUSTOMER' ? 'CANCELLED' : 'REFUNDED' });
      const actor = mode.kind === 'CUSTOMER' ? { id: mode.userId, cinemaId: null } : mode.kind === 'STAFF' ? mode.actor : mode.actor;
      await this.audit.log(actor ?? null, { action: `order.cancel.${mode.kind.toLowerCase()}`, entity: 'Order', entityId: orderId, before: { status: order.status }, after: { amount, destination }, reason, cinemaId: null }, tx);
      return { refund, pending: false as const, order };
    });
    if (!result.pending) await this.afterCancel(result.order, mode.kind === 'SESSION_CANCELLED' ? 'session-cancelled' : 'cancelled');
    return result.pending ? null : result.refund;
  }

  /** RN-46: um gestor aprova ou recusa um reembolso acima do limite. */
  async decide(refundId: string, approve: boolean, actor: Principal, note?: string) {
    if (!APPROVERS.includes(actor.role)) throw new BusinessError('FORBIDDEN', 'Só um gestor pode aprovar.', HttpStatus.FORBIDDEN);
    const result = await this.prisma.$transaction(async (tx) => {
      const pending = await tx.refund.findUnique({ where: { id: refundId }, include: { order: { include: { session: { include: { room: true } } } } } });
      if (!pending || pending.status !== 'PENDING_APPROVAL') throw notFound('Pedido de reembolso');
      if (actor.role !== 'ADMIN' && actor.cinemaId !== pending.order.session.room.cinemaId) throw notFound('Pedido de reembolso');
      if (!approve) {
        await tx.refund.update({ where: { id: refundId }, data: { status: 'REJECTED', approvedBy: actor.id, processedAt: new Date() } });
        await this.audit.log(actor, { action: 'refund.rejected', entity: 'Order', entityId: pending.orderId, reason: note }, tx);
        return null;
      }
      const order = await this.lock(tx, pending.orderId);
      if (order.status !== 'ISSUED' && order.status !== 'PAID') throw new BusinessError('NOT_CANCELLABLE', 'O pedido já não está pago.');
      await tx.refund.delete({ where: { id: refundId } });
      const refund = await this.execute(tx, order, { amount: pending.amount, destination: pending.destination, reason: pending.reason, actorId: pending.requestedBy, approvedBy: actor.id, status: 'REFUNDED' });
      await this.audit.log(actor, { action: 'refund.approved', entity: 'Order', entityId: order.id, after: { amount: pending.amount }, reason: note }, tx);
      return { refund, order };
    });
    if (result) await this.afterCancel(result.order, 'cancelled');
    return result?.refund ?? null;
  }

  private async execute(
    tx: Tx,
    order: Order,
    r: { amount: number; destination: RefundDestination; reason: string; actorId: string | null; approvedBy?: string; status: 'CANCELLED' | 'REFUNDED' },
  ): Promise<Refund> {
    const payment = await tx.payment.findFirst({ where: { orderId: order.id, status: 'SUCCEEDED' }, orderBy: { confirmedAt: 'desc' } });
    // O que foi pago com crédito volta sempre ao crédito; o resto segue o destino escolhido.
    const toCredit = r.destination === 'ACCOUNT_CREDIT' ? r.amount : Math.min(r.amount, order.creditUsed);
    const toMethod = r.amount - toCredit;
    if (toMethod > 0 && !payment) throw new BusinessError('NO_PAYMENT', 'Este pedido não tem pagamento para reembolsar.');
    if (toCredit > 0) {
      if (!order.userId) throw new BusinessError('NO_ACCOUNT', 'Sem conta de cliente para receber crédito.');
      await tx.user.update({ where: { id: order.userId }, data: { credit: { increment: toCredit } } });
    }
    const refund = await tx.refund.create({
      data: {
        orderId: order.id,
        paymentId: toMethod > 0 ? payment!.id : null,
        amount: r.amount,
        destination: toMethod > 0 ? 'ORIGINAL_METHOD' : 'ACCOUNT_CREDIT',
        status: toMethod > 0 ? 'APPROVED' : 'DONE',
        reason: r.reason,
        requestedBy: r.actorId,
        approvedBy: r.approvedBy,
        processedAt: toMethod > 0 ? null : new Date(),
      },
    });
    await this.points.reverseForOrder(tx, order.id);

    const session = await tx.session.findUniqueOrThrow({ where: { id: order.sessionId } });
    if (session.startsAt > new Date()) await this.lifecycle.adjustResources(tx, order.id, -1);
    await tx.soldSeat.deleteMany({ where: { orderId: order.id } });
    await tx.session.updateMany({ where: { id: order.sessionId, status: 'SOLD_OUT' }, data: { status: 'PUBLISHED' } });
    await tx.order.update({
      where: { id: order.id },
      data: { status: r.status, cancelReason: r.reason, cancelledAt: new Date(), qrVersion: { increment: 1 } },
    });
    return refund;
  }

  private async afterCancel(order: Order, notice: 'cancelled' | 'session-cancelled') {
    const items = await this.prisma.orderItem.findMany({ where: { orderId: order.id }, select: { seatId: true } });
    await this.realtime.session(order.sessionId, 'seats.released', items.map((i) => i.seatId));
    await this.realtime.order(order.id, 'order.closed');
    await this.queues.orderNotice(order.id, notice);
  }

  /** Worker: envia ao fornecedor os reembolsos aprovados. Repetível (o fornecedor usa payment.id). */
  async processApproved() {
    const due = await this.prisma.refund.findMany({ where: { status: 'APPROVED', paymentId: { not: null } }, include: { payment: true }, take: 50 });
    for (const refund of due) {
      try {
        await this.send(refund.payment!, refund.amount);
        await this.prisma.refund.update({ where: { id: refund.id }, data: { status: 'DONE', processedAt: new Date() } });
      } catch (error) {
        this.logger.error(`Falha no reembolso ${refund.id}`, error instanceof Error ? error.stack : error);
      }
    }
  }

  private async send(payment: Payment, amount: number) {
    if (payment.provider === BOX_OFFICE_PROVIDER) return; // devolvido ao balcão pelo funcionário
    const provider = this.providers.byKey(payment.provider);
    if (!provider) throw new Error(`Sem fornecedor "${payment.provider}"`);
    await provider.refund(payment, amount);
  }

  private async lock(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${id} FOR UPDATE`;
    const order = await tx.order.findUnique({ where: { id } });
    if (!order) throw notFound('Pedido');
    return order;
  }
}
