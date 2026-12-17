import { randomInt } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma, type Promotion, type TicketType } from '@prisma/client';
import QRCode from 'qrcode';
import { BusinessError, notFound } from '../common/errors.js';
import { luandaWeekday, MINUTE_MS } from '../common/luanda.js';
import { PrismaService, Tx } from '../infra/prisma.service.js';
import { SettingsService } from '../infra/settings.service.js';
import { PointsService } from '../loyalty/points.service.js';
import { PaymentProviders } from '../payments/payment-providers.js';
import { ACCOUNT_PROVIDER, PaymentsService } from '../payments/payments.service.js';
import { childAllowed, discountFor, seatPrices } from '../pricing/pricing.js';
import { PricingService } from '../pricing/pricing.service.js';
import { HoldStore } from '../seats/hold.store.js';
import { canAccessOrder, orderAccessToken, signTicket } from '../tickets/ticket-token.js';
import { OrderLifecycle, stockDay } from './order-lifecycle.service.js';
import { CreateOrderDto, QuoteDto } from './orders.dto.js';

// Sem 0/O, 1/I/L: o código é escrito à mão no painel de validação.
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const newCode = () =>
  `ZC-${Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('')}`;

const ORDER_DETAILS = {
  session: { include: { movie: true, room: { include: { cinema: true } } } },
  items: { include: { seat: true } },
  snacks: { include: { snack: true } },
  payments: { orderBy: { createdAt: 'desc' }, take: 1 },
} satisfies Prisma.OrderInclude;

export type OrderDetails = Prisma.OrderGetPayload<{ include: typeof ORDER_DETAILS }>;

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly holds: HoldStore,
    private readonly pricing: PricingService,
    private readonly lifecycle: OrderLifecycle,
    private readonly providers: PaymentProviders,
    private readonly points: PointsService,
    private readonly payments: PaymentsService,
  ) {}

  /** Produtos do bar disponíveis para uma sessão (RN-60, RN-61). */
  async snacksFor(sessionId: string) {
    const session = await this.prisma.session.findUnique({ where: { id: sessionId }, include: { room: true } });
    if (!session) throw notFound('Sessão');
    if (!(await this.snacksOpen(session.startsAt))) return [];
    const snacks = await this.prisma.snack.findMany({
      where: { cinemaId: session.room.cinemaId, active: true },
      orderBy: { price: 'desc' },
      include: { usage: { where: { day: stockDay(session.startsAt) } } },
    });
    return snacks
      .map(({ usage, dailyStock, ...s }) => ({
        ...s,
        available: dailyStock === null ? 20 : Math.min(20, dailyStock - (usage[0]?.used ?? 0)),
      }))
      .filter((s) => s.available > 0);
  }

  /** Calcula o total sem criar nada. O site mostra sempre estes valores (RN-27). */
  async quote(dto: QuoteDto, deviceId: string, userId?: string) {
    const { items, snacks, subtotal, discount, serviceFee, total, pointsUsed, pointsDiscount, creditUsed, account } =
      await this.price(dto, deviceId, userId);
    return {
      items: items.map(({ seatId, ticketType, price }) => ({ seatId, ticketType, price })),
      snacks,
      subtotal,
      discount,
      pointsUsed,
      pointsDiscount,
      creditUsed,
      serviceFee,
      total,
      /** O que falta pagar ao fornecedor depois do crédito da conta. */
      toPay: total - creditUsed,
      account,
    };
  }

  /** Com `userId` (sessão de cliente), o pedido fica na conta e pode usar pontos e crédito (RN-71). */
  async create(dto: CreateOrderDto, deviceId: string, userId?: string) {
    const priced = await this.price(dto, deviceId, userId);
    const { hold, session, promotion } = priced;
    await this.lifecycle.cancelForHold(hold.id);

    const code = await this.freeCode();
    const order = await this.prisma.$transaction(async (tx) => {
      // Dois pedidos em simultâneo para a mesma reserva: só o primeiro é criado.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${hold.id}))`;
      const active = await tx.order.count({
        where: { holdId: hold.id, status: { in: ['PENDING', 'AWAITING_PAYMENT'] } },
      });
      if (active) {
        throw new BusinessError('ORDER_EXISTS', 'Este pedido já está a ser processado.', HttpStatus.CONFLICT);
      }
      for (const s of priced.snacks) await this.takeStock(tx, s.snackId, s.quantity, session.startsAt);
      if (promotion) await this.takePromotion(tx, promotion, dto.email, dto.phone);
      const created = await tx.order.create({
        data: {
          code,
          userId,
          email: dto.email,
          phone: dto.phone,
          nif: dto.nif,
          termsAcceptedAt: new Date(),
          sessionId: session.id,
          subtotal: priced.subtotal,
          discount: priced.discount,
          pointsUsed: priced.pointsUsed,
          pointsDiscount: priced.pointsDiscount,
          creditUsed: priced.creditUsed,
          serviceFee: priced.serviceFee,
          total: priced.total,
          promotionId: promotion?.id,
          holdId: hold.id,
          holdExpiresAt: hold.expiresAt,
          items: {
            create: priced.items.map(({ seatId, ticketType, price }) => ({ seatId, ticketType, price })),
          },
          snacks: { create: priced.snacks },
        },
      });
      // Pontos e crédito saem da conta já; voltam se o pedido expirar ou falhar (OrderLifecycle.closeUnpaid).
      if (userId && priced.pointsUsed) await this.points.redeem(tx, userId, created.id, priced.pointsUsed);
      if (userId && priced.creditUsed) {
        const taken = await tx.user.updateMany({
          where: { id: userId, credit: { gte: priced.creditUsed } },
          data: { credit: { decrement: priced.creditUsed } },
        });
        if (!taken.count) throw new BusinessError('NOT_ENOUGH_CREDIT', 'O teu crédito mudou entretanto. Revê o pedido.', HttpStatus.CONFLICT);
      }
      return created;
    });

    let status = order.status;
    if (order.total - order.creditUsed === 0) {
      // Pago na totalidade com crédito e/ou pontos: não há fornecedor; segue a emissão normal (RN-31 a RN-33).
      const payment = await this.prisma.payment.create({
        data: {
          orderId: order.id,
          method: order.creditUsed > 0 ? 'CREDIT' : 'POINTS',
          amount: order.creditUsed,
          provider: ACCOUNT_PROVIDER,
          idempotencyKey: 'account',
        },
      });
      if ((await this.payments.succeed(payment.id)) !== 'SOLD') throw this.holdExpired();
      status = 'PAID';
    }
    return {
      id: order.id,
      code: order.code,
      accessToken: orderAccessToken(order.id),
      total: order.total,
      toPay: order.total - order.creditUsed,
      status,
      holdExpiresAt: order.holdExpiresAt,
    };
  }

  /** Modo reserva: sem pagamento online, paga-se na bilheteira (RN-36, cap. 10.5). */
  async reserve(orderId: string) {
    if ((await this.providers.activeMethods()).length) {
      throw new BusinessError('ONLINE_PAYMENT_AVAILABLE', 'Esta compra tem de ser paga online.');
    }
    const order = await this.prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: { session: true } });
    if (order.reservation) return;

    const minutes = await this.settings.get('reservation.closeBeforeMinutes');
    const until = new Date(order.session.startsAt.getTime() - minutes * MINUTE_MS);
    if (until <= new Date()) {
      throw new BusinessError('RESERVATION_CLOSED', `As reservas fecham ${minutes} minutos antes da sessão.`);
    }
    const hold = await this.holds.get(order.holdId);
    if (!hold || !(await this.holds.extend(order.holdId, until))) throw this.holdExpired();
    const { count } = await this.prisma.order.updateMany({
      where: { id: orderId, status: 'PENDING', reservation: false },
      data: {
        reservation: true,
        holdExpiresAt: until,
        serviceFee: 0, // RN-23: não se aplica na bilheteira
        total: order.subtotal - order.discount,
      },
    });
    if (!count) throw this.holdExpired();
    await this.holds.detachOwner(hold);
  }

  async findByCode(code: string, token: unknown): Promise<OrderDetails> {
    const order = await this.prisma.order.findUnique({ where: { code }, include: ORDER_DETAILS });
    // A mesma resposta nos dois casos, para não revelar que códigos existem.
    if (!order || !canAccessOrder(order.id, token)) throw notFound('Pedido');
    return order;
  }

  findDetails(orderId: string): Promise<OrderDetails> {
    return this.prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: ORDER_DETAILS });
  }

  async view(order: OrderDetails) {
    const { session, payments } = order;
    const payment = payments[0];
    const qr = order.status === 'ISSUED' ? ticketTokenFor(order) : null;
    return {
      id: order.id,
      code: order.code,
      status: order.status,
      reservation: order.reservation,
      email: order.email,
      emailed: order.ticketEmailedAt !== null,
      subtotal: order.subtotal,
      discount: order.discount,
      pointsDiscount: order.pointsDiscount,
      creditUsed: order.creditUsed,
      serviceFee: order.serviceFee,
      total: order.total,
      toPay: order.total - order.creditUsed,
      holdExpiresAt: order.holdExpiresAt,
      session: {
        id: session.id,
        startsAt: session.startsAt,
        endsAt: session.endsAt,
        format: session.format,
        room: session.room.name,
        cinema: session.room.cinema.name,
        address: session.room.cinema.address,
      },
      movie: {
        title: session.movie.title,
        ageRating: session.movie.ageRating,
        language: session.movie.language,
        durationMin: session.movie.durationMin,
        posterUrl: session.movie.posterUrl,
      },
      items: order.items
        .map((i) => ({ seat: `${i.seat.row}${i.seat.number}`, ticketType: i.ticketType, price: i.price, y: i.seat.y, x: i.seat.x }))
        .sort((a, b) => a.y - b.y || a.x - b.x)
        .map(({ seat, ticketType, price }) => ({ seat, ticketType, price })),
      snacks: order.snacks.map((s) => ({ name: s.snack.name, quantity: s.quantity, unitPrice: s.unitPrice })),
      payment: payment && {
        method: payment.method,
        status: payment.status,
        expiresAt: payment.expiresAt,
        instructions: payment.instructions,
      },
      qrSvg: qr && (await QRCode.toString(qr, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })),
    };
  }

  private async freeCode() {
    for (;;) {
      const code = newCode();
      if (!(await this.prisma.order.count({ where: { code } }))) return code;
    }
  }

  // --- cálculo -------------------------------------------------------------

  private async price(dto: QuoteDto, deviceId: string, userId?: string) {
    const hold = await this.holds.get(dto.holdId);
    if (!hold || hold.deviceId !== deviceId) throw this.holdExpired();

    const session = await this.prisma.session.findUniqueOrThrow({
      where: { id: hold.sessionId },
      include: { movie: true, room: { include: { seats: { where: { id: { in: hold.seatIds } } } } } },
    });
    if (!(await this.pricing.isOnSale(session))) {
      throw new BusinessError('SALES_CLOSED', 'A venda online para esta sessão está fechada.');
    }

    const types = new Map<string, TicketType>(dto.tickets.map((t) => [t.seatId, t.type]));
    if (
      dto.tickets.length !== hold.seatIds.length ||
      types.size !== hold.seatIds.length ||
      !hold.seatIds.every((id) => types.has(id))
    ) {
      throw new BusinessError('TICKETS_MISMATCH', 'Escolhe um tipo de bilhete para cada lugar.');
    }
    if (!childAllowed(session.movie.ageRating) && dto.tickets.some((t) => t.type === 'CHILD')) {
      throw new BusinessError('CHILD_NOT_ALLOWED', `Este filme é M/${session.movie.ageRating}: não há bilhete de Criança.`);
    }

    const { cinemaId } = session.room;
    const [rules, vip] = await Promise.all([this.pricing.rules(cinemaId, session.startsAt), this.pricing.vipPolicy()]);
    const weekday = luandaWeekday(session.startsAt);
    const items = session.room.seats.map((seat) => {
      const ticketType = types.get(seat.id)!;
      const price = seatPrices(rules, session.format, seat.kind, weekday, vip)[ticketType];
      if (price === undefined) {
        throw new BusinessError('PRICE_NOT_DEFINED', 'Este tipo de bilhete não está à venda para esta sessão.');
      }
      return { seatId: seat.id, ticketType, price };
    });

    const snacks = await this.priceSnacks(dto, cinemaId, session.startsAt);
    const subtotal =
      items.reduce((sum, i) => sum + i.price, 0) + snacks.reduce((sum, s) => sum + s.unitPrice * s.quantity, 0);

    const promotion = dto.promoCode
      ? await this.checkPromotion(dto.promoCode, {
          subtotal,
          movieId: session.movieId,
          cinemaId,
          format: session.format,
        })
      : null;
    const discount = promotion ? discountFor(promotion, subtotal) : 0;
    const serviceFee = await this.settings.get('order.serviceFee');
    const account = await this.useAccount(dto, userId, subtotal - discount, serviceFee);
    const total = subtotal - discount - account.pointsDiscount + serviceFee;
    const creditUsed = account.useCredit ? Math.min(account.credit, total) : 0;
    return {
      hold,
      session,
      items,
      snacks,
      promotion,
      subtotal,
      discount,
      serviceFee,
      total,
      pointsUsed: account.points,
      pointsDiscount: account.pointsDiscount,
      creditUsed,
      account: account.summary,
    };
  }

  /**
   * Pontos ZAP Fã e crédito da conta (RN-71, RN-25). Combinam-se com um código promocional;
   * o desconto total nunca deixa o pedido abaixo da taxa de serviço.
   */
  private async useAccount(dto: QuoteDto, userId: string | undefined, beforePoints: number, serviceFee: number) {
    const points = dto.points ?? 0;
    if (!userId) {
      if (points || dto.useCredit) {
        throw new BusinessError('LOGIN_REQUIRED', 'Entra na tua conta para usar pontos ou crédito.', HttpStatus.UNAUTHORIZED);
      }
      return { points: 0, pointsDiscount: 0, useCredit: false, credit: 0, summary: null };
    }
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { points: true, credit: true } });
    const block = await this.settings.get('points.redeemBlock');
    const blockValue = await this.settings.get('points.redeemValueKz');
    const maxPoints = Math.min(Math.floor(user.points / block), Math.floor(Math.max(0, beforePoints) / blockValue)) * block;
    const summary = { points: user.points, credit: user.credit, maxPoints, pointsBlock: block, pointsBlockValue: blockValue, serviceFee };
    if (points > user.points) throw new BusinessError('NOT_ENOUGH_POINTS', 'Não tens pontos suficientes.');
    const pointsDiscount = points ? await this.points.valueOf(points) : 0;
    if (pointsDiscount > beforePoints) {
      throw new BusinessError('POINTS_TOO_MANY', `Neste pedido podes usar até ${maxPoints} pontos.`, HttpStatus.UNPROCESSABLE_ENTITY, { maxPoints });
    }
    return { points, pointsDiscount, useCredit: Boolean(dto.useCredit), credit: user.credit, summary };
  }

  private async priceSnacks(dto: QuoteDto, cinemaId: string, startsAt: Date) {
    const wanted = new Map<string, number>();
    for (const s of dto.snacks ?? []) wanted.set(s.snackId, (wanted.get(s.snackId) ?? 0) + s.quantity);
    if (!wanted.size) return [];
    if (!(await this.snacksOpen(startsAt))) {
      throw new BusinessError('SNACKS_CLOSED', 'Já não é possível juntar snacks a esta sessão. Compra no bar.');
    }
    const found = await this.prisma.snack.findMany({
      where: { id: { in: [...wanted.keys()] }, cinemaId, active: true },
      orderBy: { id: 'asc' },
    });
    if (found.length !== wanted.size) throw notFound('Produto');
    return found.map((s) => ({ snackId: s.id, quantity: wanted.get(s.id)!, unitPrice: s.price }));
  }

  private async snacksOpen(startsAt: Date) {
    const minutes = await this.settings.get('snacks.closeBeforeMinutes');
    return Date.now() < startsAt.getTime() - minutes * MINUTE_MS;
  }

  /** RN-24, excepto os limites de uso, que só são conclusivos dentro da transacção. */
  private async checkPromotion(
    code: string,
    ctx: { subtotal: number; movieId: string; cinemaId: string; format: 'F2D' | 'F3D' | 'VIP' },
  ) {
    const promo = await this.prisma.promotion.findUnique({ where: { code } });
    const now = new Date();
    const covers = <T>(list: T[], value: T) => !list.length || list.includes(value);
    if (!promo || now < promo.validFrom || now >= promo.validTo) {
      throw new BusinessError('PROMO_INVALID', 'Código promocional inválido ou fora de validade.');
    }
    if (promo.maxUses !== null && promo.usedCount >= promo.maxUses) throw this.promoExhausted();
    if (
      !covers(promo.movieIds, ctx.movieId) ||
      !covers(promo.cinemaIds, ctx.cinemaId) ||
      !covers(promo.formats, ctx.format)
    ) {
      throw new BusinessError('PROMO_NOT_APPLICABLE', 'Este código não se aplica a esta sessão.');
    }
    if (promo.minTotal !== null && ctx.subtotal < promo.minTotal) {
      throw new BusinessError('PROMO_MIN_TOTAL', `Este código exige uma compra mínima de ${promo.minTotal} Kz.`);
    }
    return promo;
  }

  private async takePromotion(tx: Tx, promo: Promotion, email: string, phone: string) {
    // O UPDATE bloqueia a linha: as contagens seguintes são feitas um pedido de cada vez.
    const updated = await tx.$executeRaw`
      UPDATE "Promotion" SET "usedCount" = "usedCount" + 1
      WHERE id = ${promo.id} AND ("maxUses" IS NULL OR "usedCount" < "maxUses")`;
    if (!updated) throw this.promoExhausted();
    if (promo.maxPerUser === null) return;
    const used = await tx.order.count({
      where: {
        promotionId: promo.id,
        OR: [{ email }, { phone }],
        status: { in: ['PENDING', 'AWAITING_PAYMENT', 'PAID', 'ISSUED'] },
      },
    });
    if (used >= promo.maxPerUser) {
      throw new BusinessError('PROMO_ALREADY_USED', 'Já usaste este código o número máximo de vezes.');
    }
  }

  /** RN-61 */
  private async takeStock(tx: Tx, snackId: string, quantity: number, startsAt: Date) {
    const day = stockDay(startsAt);
    await tx.$executeRaw`
      INSERT INTO "SnackUsage" ("snackId", "day", "used") VALUES (${snackId}, ${day}::date, 0)
      ON CONFLICT DO NOTHING`;
    const updated = await tx.$executeRaw`
      UPDATE "SnackUsage" u SET "used" = u."used" + ${quantity}
      FROM "Snack" s
      WHERE u."snackId" = ${snackId} AND u."day" = ${day}::date AND s.id = u."snackId"
        AND (s."dailyStock" IS NULL OR u."used" + ${quantity} <= s."dailyStock")`;
    if (!updated) {
      throw new BusinessError('SNACK_OUT_OF_STOCK', 'Um dos snacks esgotou. Retira-o para continuar.', HttpStatus.CONFLICT, { snackId });
    }
  }

  private promoExhausted() {
    return new BusinessError('PROMO_EXHAUSTED', 'Este código já atingiu o limite de utilizações.');
  }

  private holdExpired() {
    return new BusinessError('HOLD_EXPIRED', 'A reserva dos lugares expirou. Escolhe de novo.', HttpStatus.GONE);
  }
}

export const ticketTokenFor = (order: OrderDetails) =>
  signTicket({ o: order.id, s: order.sessionId, n: order.items.length, v: order.qrVersion });
