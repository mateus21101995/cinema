import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { AuditService } from '../../audit/audit.service.js';
import { cinemaScope } from '../../auth/auth.guard.js';
import type { Principal } from '../../auth/principal.js';
import { BusinessError, notFound } from '../../common/errors.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { MailService } from '../../notifications/mail.service.js';
import { RefundsService } from '../../refunds/refunds.service.js';
import { inCinema, paging, period } from './common.js';
import type { OrderSearchQuery, RefundDecisionDto, RefundListQuery, StaffRefundDto } from './orders.dto.js';

const DETAIL = {
  session: { include: { movie: { select: { title: true, ageRating: true } }, room: { include: { cinema: { select: { id: true, name: true } } } } } },
  items: { include: { seat: { select: { row: true, number: true, kind: true, x: true, y: true } } } },
  snacks: { include: { snack: { select: { name: true, emoji: true } } } },
  payments: { orderBy: { createdAt: 'asc' } },
  refunds: { orderBy: { createdAt: 'asc' } },
  scans: { orderBy: { scannedAt: 'asc' }, include: { staff: { select: { name: true } } } },
  user: { select: { id: true, name: true, email: true, points: true, credit: true } },
  seller: { select: { id: true, name: true } },
  promotion: { select: { code: true } },
} satisfies Prisma.OrderInclude;

/** Vendas e bilhetes (cap. 3.5): pesquisa, detalhe, reenvio, cancelamento e reembolso (RN-46). */
@Injectable()
export class AdminOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly refunds: RefundsService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
  ) {}

  async search(user: Principal, q: OrderSearchQuery) {
    const scope = cinemaScope(user, q.cinemaId);
    const { skip, take, page, pageSize } = paging(q);
    const and: Prisma.OrderWhereInput[] = [inCinema(scope)];
    if (q.status) and.push({ status: q.status });
    if (q.channel) and.push({ channel: q.channel });
    if (q.from || q.to) {
      const p = period(q.from, q.to, 1);
      and.push({ createdAt: { gte: p.gte, lt: p.lt } });
    }
    const text = q.q?.trim();
    if (text) {
      const digits = text.replace(/\D/g, '');
      const or: Prisma.OrderWhereInput[] = [
        { code: { contains: text.toUpperCase() } },
        { email: { contains: text.toLowerCase(), mode: 'insensitive' } },
      ];
      if (digits.length >= 3) or.push({ phone: { contains: digits } });
      and.push({ OR: or });
    }
    const where: Prisma.OrderWhereInput = { AND: and };
    const [rows, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
        include: {
          session: { select: { startsAt: true, movie: { select: { title: true } }, room: { select: { name: true, cinema: { select: { name: true } } } } } },
          _count: { select: { items: true } },
          payments: { where: { status: { in: ['SUCCEEDED', 'REFUND_PENDING', 'REFUNDED'] } }, select: { method: true }, take: 1 },
        },
      }),
      this.prisma.order.count({ where }),
    ]);
    return {
      page,
      pageSize,
      total,
      items: rows.map((o) => ({
        id: o.id,
        code: o.code,
        status: o.status,
        channel: o.channel,
        reservation: o.reservation,
        email: o.email,
        phone: o.phone,
        total: o.total,
        tickets: o._count.items,
        method: o.payments[0]?.method ?? null,
        createdAt: o.createdAt,
        movie: o.session.movie.title,
        startsAt: o.session.startsAt,
        room: o.session.room.name,
        cinema: o.session.room.cinema.name,
      })),
    };
  }

  /** Detalhe completo: itens, pagamentos, entradas, reembolsos e auditoria. Outro cinema = 404. */
  async detail(user: Principal, id: string) {
    const order = await this.prisma.order.findUnique({ where: { id }, include: DETAIL });
    if (!order || !this.canSee(user, order.session.room.cinemaId)) throw notFound('Pedido');
    const logs = await this.prisma.auditLog.findMany({ where: { entity: 'Order', entityId: id }, orderBy: { createdAt: 'asc' } });
    const names = await this.names([...logs.map((l) => l.actorId), ...order.refunds.flatMap((r) => [r.requestedBy, r.approvedBy])]);
    const { session } = order;
    return {
      id: order.id,
      code: order.code,
      status: order.status,
      channel: order.channel,
      reservation: order.reservation,
      email: order.email,
      phone: order.phone,
      nif: order.nif,
      createdAt: order.createdAt,
      paidAt: order.paidAt,
      holdExpiresAt: order.holdExpiresAt,
      ticketEmailedAt: order.ticketEmailedAt,
      cancelReason: order.cancelReason,
      cancelledAt: order.cancelledAt,
      subtotal: order.subtotal,
      discount: order.discount,
      pointsDiscount: order.pointsDiscount,
      creditUsed: order.creditUsed,
      serviceFee: order.serviceFee,
      total: order.total,
      promoCode: order.promotion?.code ?? null,
      customer: order.user,
      seller: order.seller,
      session: {
        id: session.id,
        startsAt: session.startsAt,
        format: session.format,
        status: session.status,
        movie: session.movie.title,
        ageRating: session.movie.ageRating,
        room: session.room.name,
        cinema: session.room.cinema,
      },
      items: [...order.items]
        .sort((a, b) => a.seat.y - b.seat.y || a.seat.x - b.seat.x)
        .map((i) => ({ id: i.id, seat: `${i.seat.row}${i.seat.number}`, kind: i.seat.kind, ticketType: i.ticketType, price: i.price, admittedAt: i.admittedAt })),
      snacks: order.snacks.map((s) => ({ name: s.snack.name, emoji: s.snack.emoji, quantity: s.quantity, unitPrice: s.unitPrice, deliveredAt: s.deliveredAt })),
      payments: order.payments.map((p) => ({
        id: p.id,
        method: p.method,
        status: p.status,
        amount: p.amount,
        provider: p.provider,
        createdAt: p.createdAt,
        confirmedAt: p.confirmedAt,
      })),
      refunds: order.refunds.map((r) => ({
        id: r.id,
        amount: r.amount,
        destination: r.destination,
        status: r.status,
        reason: r.reason,
        requestedBy: r.requestedBy ? (names.get(r.requestedBy) ?? r.requestedBy) : null,
        approvedBy: r.approvedBy ? (names.get(r.approvedBy) ?? r.approvedBy) : null,
        createdAt: r.createdAt,
        processedAt: r.processedAt,
      })),
      scans: order.scans.map((s) => ({ id: s.id, kind: s.kind, result: s.result, admitted: s.admitted, post: s.post, staff: s.staff.name, offline: s.offline, conflict: s.conflict, scannedAt: s.scannedAt })),
      audit: logs.map((l) => ({ id: l.id, action: l.action, actor: names.get(l.actorId) ?? l.actorId, reason: l.reason, before: l.before, after: l.after, createdAt: l.createdAt })),
    };
  }

  async byCode(user: Principal, code: string) {
    const normalized = code.trim().toUpperCase().replace(/^ZC-?/, 'ZC-');
    const order = await this.prisma.order.findUnique({ where: { code: normalized }, select: { id: true } });
    if (!order) throw notFound('Pedido');
    return this.detail(user, order.id);
  }

  /** Reenvia o bilhete por email (e SMS), mesmo que já tenha sido enviado. */
  async resend(user: Principal, id: string) {
    const order = await this.detail(user, id);
    if (order.status !== 'ISSUED') throw new BusinessError('TICKET_NOT_ISSUED', 'Só se reenviam bilhetes emitidos.');
    if (!order.email && !order.phone) throw new BusinessError('NO_CONTACT', 'Este pedido não tem email nem telemóvel.');
    await this.mail.sendTicket(id, { resend: true });
    await this.audit.log(user, { action: 'ticket.resent', entity: 'Order', entityId: id, after: { email: order.email }, cinemaId: order.session.cinema.id });
    const { ticketEmailedAt } = await this.prisma.order.findUniqueOrThrow({ where: { id }, select: { ticketEmailedAt: true } });
    return { sent: true, emailedAt: ticketEmailedAt };
  }

  /** RN-46: motivo obrigatório; acima do limite, a bilheteira cria um pedido de aprovação. */
  async refund(user: Principal, id: string, dto: StaffRefundDto) {
    await this.detail(user, id);
    const refund = await this.refunds.cancelOrder(id, dto.reason, { kind: 'STAFF', actor: user, amount: dto.amount, destination: dto.destination });
    return refund ? { status: 'REFUNDED' as const, refund } : { status: 'PENDING_APPROVAL' as const };
  }

  // --- reembolsos ------------------------------------------------------------

  async refundList(user: Principal, q: RefundListQuery) {
    const scope = cinemaScope(user, q.cinemaId);
    const { skip, take, page, pageSize } = paging(q);
    const where: Prisma.RefundWhereInput = {
      order: inCinema(scope),
      ...(q.status ? { status: q.status } : {}),
      // A bilheteira só acompanha os pedidos que fez.
      ...(user.role === 'BOX_OFFICE' ? { requestedBy: user.id } : {}),
    };
    const [rows, total, pending] = await Promise.all([
      this.prisma.refund.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
        include: {
          order: {
            select: {
              id: true,
              code: true,
              total: true,
              status: true,
              channel: true,
              session: { select: { startsAt: true, movie: { select: { title: true } }, room: { select: { cinema: { select: { name: true } } } } } },
            },
          },
          payment: { select: { method: true } },
        },
      }),
      this.prisma.refund.count({ where }),
      this.prisma.refund.count({ where: { ...where, status: 'PENDING_APPROVAL' } }),
    ]);
    const names = await this.names(rows.flatMap((r) => [r.requestedBy, r.approvedBy]));
    return {
      page,
      pageSize,
      total,
      pending,
      items: rows.map((r) => ({
        id: r.id,
        status: r.status,
        amount: r.amount,
        destination: r.destination,
        reason: r.reason,
        method: r.payment?.method ?? null,
        requestedBy: r.requestedBy ? (names.get(r.requestedBy) ?? 'Cliente') : 'Cliente ou sistema',
        approvedBy: r.approvedBy ? (names.get(r.approvedBy) ?? r.approvedBy) : null,
        createdAt: r.createdAt,
        processedAt: r.processedAt,
        order: {
          id: r.order.id,
          code: r.order.code,
          total: r.order.total,
          status: r.order.status,
          channel: r.order.channel,
          movie: r.order.session.movie.title,
          startsAt: r.order.session.startsAt,
          cinema: r.order.session.room.cinema.name,
        },
      })),
    };
  }

  async decide(user: Principal, id: string, dto: RefundDecisionDto) {
    if (!dto.approve && !dto.note?.trim()) throw new BusinessError('REASON_REQUIRED', 'Indica o motivo da recusa.');
    const refund = await this.refunds.decide(id, dto.approve, user, dto.note);
    return { status: dto.approve ? 'REFUNDED' : 'REJECTED', refund };
  }

  private canSee(user: Principal, cinemaId: string) {
    return user.role === 'ADMIN' || user.cinemaId === cinemaId;
  }

  private async names(ids: (string | null | undefined)[]) {
    const unique = [...new Set(ids.filter((x): x is string => Boolean(x) && x !== 'system'))];
    const users = unique.length ? await this.prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } }) : [];
    const map = new Map(users.map((u) => [u.id, u.name]));
    map.set('system', 'Sistema');
    return map;
  }
}

