import { HttpStatus, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import QRCode from 'qrcode';
import { AuthService } from '../auth/auth.service.js';
import { hashSecret, verifySecret } from '../auth/password.js';
import { BusinessError, notFound } from '../common/errors.js';
import { MINUTE_MS } from '../common/luanda.js';
import { PrismaService } from '../infra/prisma.service.js';
import { SettingsService } from '../infra/settings.service.js';
import { PointsService } from '../loyalty/points.service.js';
import { RefundsService } from '../refunds/refunds.service.js';
import { orderAccessToken, signTicket } from '../tickets/ticket-token.js';
import type { UpdateProfileDto } from './account.dto.js';

export const MY_ORDER = {
  session: { include: { movie: true, room: { include: { cinema: true } } } },
  items: { include: { seat: true } },
  snacks: { include: { snack: true } },
} satisfies Prisma.OrderInclude;
type MyOrder = Prisma.OrderGetPayload<{ include: typeof MY_ORDER }>;

/** Estados que aparecem em "Os meus bilhetes" (os pedidos não pagos ficam de fora, excepto reservas). */
const VISIBLE: Prisma.OrderWhereInput = {
  OR: [
    { status: { in: ['PAID', 'ISSUED', 'CANCELLED', 'REFUNDED', 'PARTIALLY_REFUNDED'] }, paidAt: { not: null } },
    { status: 'PENDING', reservation: true },
  ],
};

@Injectable()
export class AccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly points: PointsService,
    private readonly refunds: RefundsService,
    private readonly auth: AuthService,
  ) {}

  // --- perfil ----------------------------------------------------------------

  async profile(userId: string) {
    const u = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!u || u.deletedAt) throw notFound('Conta');
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      phone: u.phone,
      favoriteCinemaId: u.favoriteCinemaId,
      notifyEmail: u.notifyEmail,
      notifySms: u.notifySms,
      points: u.points,
      credit: u.credit,
      createdAt: u.createdAt,
    };
  }

  async update(userId: string, dto: UpdateProfileDto) {
    if (dto.phone) {
      // A entrada por SMS procura a conta pelo telemóvel: não pode haver duas com o mesmo.
      const other = await this.prisma.user.findFirst({ where: { phone: dto.phone, id: { not: userId }, deletedAt: null } });
      if (other) throw new BusinessError('PHONE_TAKEN', 'Este telemóvel já está associado a outra conta.', HttpStatus.CONFLICT);
    }
    if (dto.favoriteCinemaId) {
      const cinema = await this.prisma.cinema.findFirst({ where: { id: dto.favoriteCinemaId, active: true } });
      if (!cinema) throw notFound('Cinema');
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        name: dto.name,
        phone: dto.phone,
        favoriteCinemaId: dto.favoriteCinemaId === undefined ? undefined : dto.favoriteCinemaId || null,
        notifyEmail: dto.notifyEmail,
        notifySms: dto.notifySms,
      },
    });
    return this.profile(userId);
  }

  async changePassword(userId: string, current: string, password: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await verifySecret(user.passwordHash, current))) {
      throw new BusinessError('WRONG_PASSWORD', 'A palavra-passe actual não está correcta.', HttpStatus.FORBIDDEN);
    }
    await this.prisma.user.update({ where: { id: userId }, data: { passwordHash: await hashSecret(password) } });
  }

  /**
   * RN-82: anonimiza os dados pessoais da conta e dos pedidos. Os pedidos, pagamentos,
   * reembolsos e pontos mantêm-se (registos de vendas para efeitos fiscais), sem nome,
   * email nem telemóvel. O NIF fica no pedido porque faz parte da factura-recibo emitida (RN-37).
   */
  async deleteAccount(userId: string, password: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.deletedAt) throw notFound('Conta');
    if (!(await verifySecret(user.passwordHash, password))) {
      throw new BusinessError('WRONG_PASSWORD', 'A palavra-passe não está correcta.', HttpStatus.FORBIDDEN);
    }
    const inProgress = await this.prisma.order.count({ where: { userId, status: 'AWAITING_PAYMENT' } });
    if (inProgress) {
      throw new BusinessError('PAYMENT_IN_PROGRESS', 'Tens um pagamento em curso. Espera que termine e tenta de novo.', HttpStatus.CONFLICT);
    }
    await this.prisma.$transaction(async (tx) => {
      const orders = await tx.order.findMany({ where: { OR: [{ userId }, { email: user.email }] }, select: { id: true } });
      for (const o of orders) {
        await tx.order.update({ where: { id: o.id }, data: { email: `anonimo-${o.id}@anonimizado.invalid`, phone: '+244000000000' } });
      }
      await tx.comingSoonAlert.deleteMany({ where: { email: user.email } });
      await tx.user.update({
        where: { id: userId },
        data: {
          name: 'Conta eliminada',
          email: `eliminada-${userId}@anonimizado.invalid`,
          phone: null,
          passwordHash: null,
          pinHash: null,
          favoriteCinemaId: null,
          notifyEmail: false,
          notifySms: false,
          deletedAt: new Date(),
        },
      });
    });
    await this.auth.revokeAll(userId);
  }

  // --- os meus bilhetes ------------------------------------------------------

  async orders(userId: string, scope: 'upcoming' | 'past') {
    const now = new Date();
    const where: Prisma.OrderWhereInput =
      scope === 'upcoming'
        ? { userId, AND: [VISIBLE], status: { in: ['PAID', 'ISSUED', 'PENDING'] }, session: { endsAt: { gt: now } } }
        : {
            userId,
            AND: [VISIBLE, { OR: [{ session: { endsAt: { lte: now } } }, { status: { in: ['CANCELLED', 'REFUNDED', 'PARTIALLY_REFUNDED'] } }] }],
          };
    const orders = await this.prisma.order.findMany({
      where,
      include: MY_ORDER,
      orderBy: { session: { startsAt: scope === 'upcoming' ? 'asc' : 'desc' } },
      take: 100,
    });
    const rules = await this.rules();
    return Promise.all(orders.map((o) => this.view(o, rules)));
  }

  async order(userId: string, orderId: string) {
    const order = await this.prisma.order.findFirst({ where: { id: orderId, userId }, include: MY_ORDER });
    if (!order) throw notFound('Pedido');
    return this.view(order, await this.rules());
  }

  async rules() {
    const [exchange, cancel, destination] = await Promise.all([
      this.settings.get('exchange.untilMinutesBefore'),
      this.settings.get('cancel.untilMinutesBefore'),
      this.settings.get('cancel.destination'),
    ]);
    return { exchangeMinutes: exchange, cancelMinutes: cancel, cancelDestination: destination === 'ORIGINAL_METHOD' ? 'ORIGINAL_METHOD' : 'ACCOUNT_CREDIT' };
  }

  /** Contrato de GET /me/orders (também usado pela app móvel). */
  private async view(o: MyOrder, rules: Awaited<ReturnType<AccountService['rules']>>) {
    const { session } = o;
    const now = Date.now();
    const exchangeDeadline = new Date(session.startsAt.getTime() - rules.exchangeMinutes * MINUTE_MS);
    const cancelDeadline = new Date(session.startsAt.getTime() - rules.cancelMinutes * MINUTE_MS);
    const used = o.items.some((i) => i.admittedAt);
    const paid = o.status === 'ISSUED' || o.status === 'PAID';
    const live = session.status === 'PUBLISHED' || session.status === 'SOLD_OUT';
    const qr = o.status === 'ISSUED' ? signTicket({ o: o.id, s: o.sessionId, n: o.items.length, v: o.qrVersion }) : null;
    return {
      id: o.id,
      code: o.code,
      status: o.status,
      reservation: o.reservation,
      accessToken: orderAccessToken(o.id),
      qr,
      qrSvg: qr && (await QRCode.toString(qr, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })),
      session: {
        id: session.id,
        startsAt: session.startsAt,
        endsAt: session.endsAt,
        format: session.format,
        status: session.status,
        room: session.room.name,
        cinema: session.room.cinema.name,
        cinemaId: session.room.cinemaId,
        address: session.room.cinema.address,
      },
      movie: { title: session.movie.title, slug: session.movie.slug, posterUrl: session.movie.posterUrl, ageRating: session.movie.ageRating },
      items: o.items
        .slice()
        .sort((a, b) => a.seat.y - b.seat.y || a.seat.x - b.seat.x)
        .map((i) => ({ seat: `${i.seat.row}${i.seat.number}`, seatId: i.seatId, ticketType: i.ticketType, price: i.price, admitted: i.admittedAt !== null })),
      snacks: o.snacks.map((s) => ({ name: s.snack.name, quantity: s.quantity, delivered: s.deliveredAt !== null })),
      subtotal: o.subtotal,
      discount: o.discount,
      pointsDiscount: o.pointsDiscount,
      creditUsed: o.creditUsed,
      serviceFee: o.serviceFee,
      total: o.total,
      exchanged: o.exchangeCount > 0,
      canExchange: paid && live && !used && o.exchangeCount === 0 && now < exchangeDeadline.getTime(),
      canCancel: paid && live && !used && now < cancelDeadline.getTime(),
      exchangeDeadline,
      cancelDeadline,
      /** RN-42, RN-43: o que o cliente recebe se cancelar agora. */
      cancelRefund: { amount: Math.max(0, o.total - o.serviceFee), destination: rules.cancelDestination },
    };
  }

  // --- cancelar e pontos -----------------------------------------------------

  /** RN-42, RN-43, RN-44, RN-72 (RefundsService verifica o dono, o prazo e as entradas). */
  async cancel(userId: string, orderId: string, reason?: string) {
    const refund = await this.refunds.cancelOrder(orderId, reason || 'Cancelado pelo cliente', { kind: 'CUSTOMER', userId });
    const { credit } = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { credit: true } });
    return { amount: refund?.amount ?? 0, destination: refund?.destination ?? null, credit };
  }

  async pointsSummary(userId: string) {
    const [summary, user, block, blockValue] = await Promise.all([
      this.points.summary(userId),
      this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { credit: true } }),
      this.settings.get('points.redeemBlock'),
      this.settings.get('points.redeemValueKz'),
    ]);
    const orderIds = [...new Set(summary.history.map((h) => h.orderId).filter((id): id is string => Boolean(id)))];
    const codes = new Map(
      (await this.prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, code: true } })).map((o) => [o.id, o.code]),
    );
    return {
      ...summary,
      credit: user.credit,
      rules: { block, blockValue, perKz: await this.settings.get('points.perKz'), validityMonths: await this.settings.get('points.validityMonths') },
      history: summary.history.map((h) => ({ ...h, orderCode: h.orderId ? (codes.get(h.orderId) ?? null) : null })),
    };
  }
}
