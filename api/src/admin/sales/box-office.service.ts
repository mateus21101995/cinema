import { randomInt, randomUUID } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import type { PaymentMethod, TicketType } from '@prisma/client';
import { AuditService } from '../../audit/audit.service.js';
import { cinemaScope } from '../../auth/auth.guard.js';
import type { Principal } from '../../auth/principal.js';
import { BusinessError, notFound } from '../../common/errors.js';
import { luandaDay, luandaDayRange, luandaWeekday, MINUTE_MS } from '../../common/luanda.js';
import { PrismaService, type Tx } from '../../infra/prisma.service.js';
import { SettingsService } from '../../infra/settings.service.js';
import { JobsService } from '../../jobs/jobs.service.js';
import { stockDay } from '../../orders/order-lifecycle.service.js';
import { OrdersService, ticketTokenFor } from '../../orders/orders.service.js';
import { PaymentsService } from '../../payments/payments.service.js';
import { childAllowed, seatPrices } from '../../pricing/pricing.js';
import { PricingService } from '../../pricing/pricing.service.js';
import { RealtimePublisher } from '../../realtime/realtime.publisher.js';
import { BOX_OFFICE_PROVIDER } from '../../refunds/refunds.service.js';
import { type Hold, HoldStore } from '../../seats/hold.store.js';
import { findSingleGaps } from '../../seats/seat-rules.js';
import { ticketPdf } from '../../tickets/ticket-pdf.js';
import type { BoxOfficeHoldDto, BoxOfficeQuoteDto, BoxOfficeSaleDto, PayReservationDto } from './box-office.dto.js';

/** RN-03: a bilheteira vende até 30 minutos depois do início (o site fecha antes). */
export const BOX_OFFICE_CLOSE_AFTER_START_MIN = 30;
/** Limite técnico por venda ao balcão (RN-12 não se aplica à bilheteira). */
export const BOX_OFFICE_MAX_SEATS = 200;

const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const newCode = () => `ZC-${Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('')}`;

/** Cada funcionário tem a sua reserva por sessão, como um dispositivo (RN-13). */
const deviceOf = (user: Principal) => `box-office:${user.id}`;

const seatTaken = () =>
  new BusinessError('SEAT_TAKEN', 'Um dos lugares acabou de ser ocupado. Escolhe outro.', HttpStatus.CONFLICT);
const holdExpired = () =>
  new BusinessError('HOLD_EXPIRED', 'A reserva dos lugares expirou. Escolhe-os de novo.', HttpStatus.GONE);

/**
 * Venda ao balcão (cap. 3.5, 10.4): o mesmo caminho da compra online (reserva no Redis,
 * venda numa transacção com SoldSeat, emissão do bilhete), sem taxa de serviço (RN-23),
 * sem limite de 10 lugares (RN-12) e até 30 minutos depois do início (RN-03).
 * O pagamento (dinheiro ou TPA) é registado como confirmado pelo funcionário.
 */
@Injectable()
export class BoxOfficeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly holds: HoldStore,
    private readonly pricing: PricingService,
    private readonly payments: PaymentsService,
    private readonly jobs: JobsService,
    private readonly orders: OrdersService,
    private readonly realtime: RealtimePublisher,
    private readonly audit: AuditService,
  ) {}

  // --- sessões e mapa --------------------------------------------------------

  async sessions(user: Principal, cinemaId?: string, day?: string) {
    const scope = cinemaScope(user, cinemaId);
    const sessions = await this.prisma.session.findMany({
      where: {
        startsAt: luandaDayRange(day ?? luandaDay(new Date())),
        status: { in: ['PUBLISHED', 'SOLD_OUT'] },
        ...(scope ? { room: { cinemaId: scope } } : {}),
      },
      orderBy: { startsAt: 'asc' },
      include: {
        movie: { select: { title: true, ageRating: true, posterUrl: true, durationMin: true } },
        room: { select: { name: true, cinema: { select: { id: true, name: true } }, _count: { select: { seats: { where: { kind: { not: 'BLOCKED' } } } } } } },
        _count: { select: { soldSeats: true } },
      },
    });
    return sessions.map((s) => ({
      id: s.id,
      startsAt: s.startsAt,
      format: s.format,
      status: s.status,
      movie: s.movie,
      room: s.room.name,
      cinema: s.room.cinema,
      capacity: s.room._count.seats,
      sold: s._count.soldSeats,
      open: isOpen(s.startsAt),
    }));
  }

  async seatMap(user: Principal, sessionId: string) {
    const session = await this.load(user, sessionId);
    const seats = session.room.seats;
    const [sold, held, mine, rules, vip, snacks] = await Promise.all([
      this.prisma.soldSeat.findMany({ where: { sessionId }, select: { seatId: true } }),
      this.holds.heldSeats(sessionId, seats.map((s) => s.id)),
      this.holds.findByDevice(sessionId, deviceOf(user)),
      this.pricing.rules(session.room.cinemaId, session.startsAt),
      this.pricing.vipPolicy(),
      this.snacks(session.room.cinemaId, session.startsAt),
    ]);
    const soldSet = new Set(sold.map((s) => s.seatId));
    const weekday = luandaWeekday(session.startsAt);
    const table = (kind: 'STANDARD' | 'VIP') => {
      const prices = seatPrices(rules, session.format, kind, weekday, vip);
      if (!childAllowed(session.movie.ageRating)) delete prices.CHILD; // RN-22
      return prices;
    };
    const state = (id: string, kind: string) => {
      if (kind === 'BLOCKED') return 'blocked';
      if (soldSet.has(id)) return 'sold';
      const holder = held.get(id);
      if (holder && holder === mine?.id) return 'mine';
      return holder ? 'held' : 'free';
    };
    return {
      session: {
        id: session.id,
        startsAt: session.startsAt,
        format: session.format,
        room: session.room.name,
        noSingleGap: session.room.noSingleGap,
        cinema: { id: session.room.cinema.id, name: session.room.cinema.name },
        movie: { title: session.movie.title, ageRating: session.movie.ageRating, posterUrl: session.movie.posterUrl },
        open: isOpen(session.startsAt),
        closesAt: new Date(session.startsAt.getTime() + BOX_OFFICE_CLOSE_AFTER_START_MIN * MINUTE_MS),
      },
      seats: seats.map((s) => ({ id: s.id, row: s.row, number: s.number, x: s.x, y: s.y, kind: s.kind, state: state(s.id, s.kind) })),
      prices: { standard: table('STANDARD'), vip: table('VIP') },
      snacks,
      hold: mine && { id: mine.id, seatIds: mine.seatIds, expiresAt: mine.expiresAt },
    };
  }

  /** Stock do dia da sessão (RN-61). Ao balcão não há o limite de 30 minutos do site (RN-60 é da compra online). */
  private async snacks(cinemaId: string, startsAt: Date) {
    const list = await this.prisma.snack.findMany({
      where: { cinemaId, active: true },
      orderBy: { price: 'desc' },
      include: { usage: { where: { day: stockDay(startsAt) } } },
    });
    return list.map((s) => ({
      id: s.id,
      name: s.name,
      emoji: s.emoji,
      price: s.price,
      available: s.dailyStock === null ? null : Math.max(0, s.dailyStock - (s.usage[0]?.used ?? 0)),
    }));
  }

  // --- reserva temporária ----------------------------------------------------

  async hold(user: Principal, dto: BoxOfficeHoldDto) {
    const session = await this.load(user, dto.sessionId);
    assertOpen(session.startsAt);
    const selected = new Set(dto.seatIds);
    if (selected.size > BOX_OFFICE_MAX_SEATS) {
      throw new BusinessError('TOO_MANY_SEATS', `No máximo ${BOX_OFFICE_MAX_SEATS} lugares por venda.`);
    }
    const seats = session.room.seats;
    const chosen = seats.filter((s) => selected.has(s.id));
    if (chosen.length !== selected.size) throw notFound('Lugar');
    if (chosen.some((s) => s.kind === 'BLOCKED')) throw seatTaken(); // RN-17

    const device = deviceOf(user);
    const previous = await this.holds.findByDevice(session.id, device);
    if (session.room.noSingleGap && !dto.allowGap) {
      const [held, sold] = await Promise.all([
        this.holds.heldSeats(session.id, seats.map((s) => s.id)),
        this.prisma.soldSeat.findMany({ where: { sessionId: session.id }, select: { seatId: true } }),
      ]);
      const taken = new Set(sold.map((s) => s.seatId));
      for (const s of seats) if (s.kind === 'BLOCKED') taken.add(s.id);
      for (const [id, holder] of held) if (holder !== previous?.id) taken.add(id);
      const gaps = findSingleGaps(seats, taken, selected);
      if (gaps.length) {
        const labels = gaps.map((g) => `${g.row}${g.number}`);
        throw new BusinessError('SINGLE_SEAT_GAP', `Esta escolha deixa um lugar isolado (${labels.join(', ')}).`, HttpStatus.UNPROCESSABLE_ENTITY, {
          seats: labels,
        });
      }
    }

    const minutes = await this.settings.get('hold.minutes');
    const hold: Hold = {
      id: randomUUID(),
      sessionId: session.id,
      deviceId: device,
      seatIds: [...selected],
      expiresAt: new Date(Date.now() + minutes * MINUTE_MS),
    };
    const result = await this.holds.acquire(hold);
    if ('takenSeatId' in result) throw seatTaken();
    const alreadySold = await this.prisma.soldSeat.count({ where: { sessionId: session.id, seatId: { in: hold.seatIds } } });
    if (alreadySold) {
      await this.holds.release(hold.id, session.id, hold.seatIds);
      await this.realtime.session(session.id, 'seats.released', result.released);
      throw seatTaken();
    }
    await this.realtime.session(session.id, 'seats.released', result.released);
    await this.realtime.session(session.id, 'seats.held', hold.seatIds);
    return { holdId: hold.id, seatIds: hold.seatIds, expiresAt: hold.expiresAt };
  }

  async release(user: Principal, holdId: string) {
    const hold = await this.holds.get(holdId);
    if (!hold || hold.deviceId !== deviceOf(user)) return;
    const released = await this.holds.release(holdId, hold.sessionId, hold.seatIds);
    await this.realtime.session(hold.sessionId, 'seats.released', released);
  }

  // --- preço e venda ---------------------------------------------------------

  async quote(user: Principal, dto: BoxOfficeQuoteDto) {
    const { items, snacks, subtotal, total } = await this.price(user, dto);
    return { items, snacks, subtotal, serviceFee: 0, total };
  }

  async sell(user: Principal, dto: BoxOfficeSaleDto, idempotencyKey?: string) {
    if (idempotencyKey) {
      // O mesmo pedido repetido (ex.: duplo clique, ligação que caiu) devolve a mesma venda.
      const repeated = await this.prisma.payment.findFirst({
        where: { provider: BOX_OFFICE_PROVIDER, idempotencyKey, order: { sellerId: user.id } },
      });
      if (repeated) return this.result(repeated.orderId, null);
    }
    const priced = await this.price(user, dto);
    const change = cashChange(dto.method, dto.cashReceived, priced.total);
    const customer = dto.email
      ? await this.prisma.user.findFirst({ where: { email: dto.email, role: 'CUSTOMER', deletedAt: null }, select: { id: true } })
      : null;
    const code = await this.freeCode();

    const { order, payment } = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${priced.hold.id}))`;
      const active = await tx.order.count({ where: { holdId: priced.hold.id, status: { in: ['PENDING', 'AWAITING_PAYMENT', 'PAID', 'ISSUED'] } } });
      if (active) throw new BusinessError('ORDER_EXISTS', 'Estes lugares já foram vendidos nesta venda.', HttpStatus.CONFLICT);
      for (const s of priced.snacks) await takeStock(tx, s.snackId, s.quantity, priced.session.startsAt);
      const order = await tx.order.create({
        data: {
          code,
          channel: 'BOX_OFFICE',
          sellerId: user.id,
          userId: customer?.id,
          email: dto.email ?? '',
          phone: dto.phone ?? '',
          nif: dto.nif,
          sessionId: priced.session.id,
          subtotal: priced.subtotal,
          serviceFee: 0, // RN-23
          total: priced.total,
          holdId: priced.hold.id,
          holdExpiresAt: priced.hold.expiresAt,
          items: { create: priced.items },
          snacks: { create: priced.snacks },
        },
      });
      const payment = await tx.payment.create({
        data: {
          orderId: order.id,
          method: dto.method,
          status: 'PENDING',
          amount: priced.total,
          provider: BOX_OFFICE_PROVIDER,
          idempotencyKey: idempotencyKey ?? randomUUID(),
          instructions: change === null ? undefined : { cashReceived: dto.cashReceived, change },
        },
      });
      return { order, payment };
    });

    await this.settle(payment.id, order.id);
    await this.audit.log(user, {
      action: 'box-office.sale',
      entity: 'Order',
      entityId: order.id,
      after: { code, total: priced.total, method: dto.method, seats: priced.items.length, snacks: priced.snacks.length },
      cinemaId: priced.session.room.cinemaId,
    });
    return this.result(order.id, change);
  }

  /** Cap. 10.5: reserva do site paga ao balcão até 30 minutos antes da sessão. */
  async payReservation(user: Principal, orderId: string, dto: PayReservationDto, idempotencyKey?: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, include: { session: { include: { room: true } } } });
    if (!order || (user.role !== 'ADMIN' && order.session.room.cinemaId !== user.cinemaId)) throw notFound('Pedido');
    if (!order.reservation) throw new BusinessError('NOT_A_RESERVATION', 'Este pedido não é uma reserva para pagar na bilheteira.');
    if (order.status !== 'PENDING') {
      throw new BusinessError('ORDER_NOT_PAYABLE', order.status === 'EXPIRED' ? 'A reserva expirou e os lugares foram libertados.' : 'Esta reserva já não pode ser paga.', HttpStatus.CONFLICT);
    }
    if (order.holdExpiresAt <= new Date()) {
      throw new BusinessError('RESERVATION_EXPIRED', 'O prazo da reserva terminou (30 minutos antes da sessão).', HttpStatus.CONFLICT);
    }
    const change = cashChange(dto.method, dto.cashReceived, order.total);

    const payment = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
      const current = await tx.order.findUniqueOrThrow({ where: { id: orderId } });
      if (current.status !== 'PENDING') throw new BusinessError('ORDER_NOT_PAYABLE', 'Esta reserva já não pode ser paga.', HttpStatus.CONFLICT);
      await tx.order.update({ where: { id: orderId }, data: { sellerId: user.id, nif: dto.nif ?? current.nif } });
      return tx.payment.create({
        data: {
          orderId,
          method: dto.method,
          status: 'PENDING',
          amount: current.total,
          provider: BOX_OFFICE_PROVIDER,
          idempotencyKey: idempotencyKey ?? randomUUID(),
          instructions: change === null ? undefined : { cashReceived: dto.cashReceived, change },
        },
      });
    });
    await this.settle(payment.id, orderId);
    await this.audit.log(user, {
      action: 'box-office.reservation-paid',
      entity: 'Order',
      entityId: orderId,
      before: { status: 'PENDING' },
      after: { total: order.total, method: dto.method },
      cinemaId: order.session.room.cinemaId,
    });
    return this.result(orderId, change);
  }

  /** Bilhete em PDF para imprimir ao balcão (reimpressão fica na auditoria). */
  async ticket(user: Principal, orderId: string) {
    const order = await this.orders.findDetails(orderId).catch(() => null);
    if (!order || (user.role !== 'ADMIN' && order.session.room.cinemaId !== user.cinemaId)) throw notFound('Pedido');
    if (order.status !== 'ISSUED') throw new BusinessError('TICKET_NOT_ISSUED', 'O bilhete ainda não foi emitido.');
    await this.audit.log(user, { action: 'ticket.printed', entity: 'Order', entityId: order.id, cinemaId: order.session.room.cinemaId });
    return { code: order.code, pdf: await ticketPdf(order, ticketTokenFor(order)) };
  }

  /**
   * Confirma o pagamento pelo mesmo caminho do site (RN-31 a RN-33): SoldSeat, estado PAGO,
   * evento sale.created; depois emite o bilhete logo, para o poder imprimir.
   */
  private async settle(paymentId: string, orderId: string) {
    const outcome = await this.payments.succeed(paymentId);
    if (outcome !== 'SOLD') {
      // Ninguém pagou ainda ao balcão: não há nada a devolver.
      await this.prisma.payment.updateMany({ where: { id: paymentId, status: 'REFUND_PENDING' }, data: { status: 'FAILED' } });
      throw seatTaken();
    }
    await this.jobs.issueTicket(orderId);
  }

  private async result(orderId: string, change: number | null) {
    const order = await this.orders.findDetails(orderId);
    return { change, order: await this.orders.view(order) };
  }

  private async price(user: Principal, dto: BoxOfficeQuoteDto) {
    const hold = await this.holds.get(dto.holdId);
    if (!hold || hold.deviceId !== deviceOf(user)) throw holdExpired();
    const session = await this.load(user, hold.sessionId);
    assertOpen(session.startsAt);

    const types = new Map<string, TicketType>(dto.tickets.map((t) => [t.seatId, t.type]));
    if (dto.tickets.length !== hold.seatIds.length || types.size !== hold.seatIds.length || !hold.seatIds.every((id) => types.has(id))) {
      throw new BusinessError('TICKETS_MISMATCH', 'Escolhe um tipo de bilhete para cada lugar.');
    }
    if (!childAllowed(session.movie.ageRating) && dto.tickets.some((t) => t.type === 'CHILD')) {
      throw new BusinessError('CHILD_NOT_ALLOWED', `Este filme é M/${session.movie.ageRating}: não há bilhete de Criança.`); // RN-22
    }
    const [rules, vip] = await Promise.all([this.pricing.rules(session.room.cinemaId, session.startsAt), this.pricing.vipPolicy()]);
    const weekday = luandaWeekday(session.startsAt);
    const seats = new Map(session.room.seats.map((s) => [s.id, s]));
    const items = hold.seatIds.map((seatId) => {
      const seat = seats.get(seatId)!;
      const ticketType = types.get(seatId)!;
      const price = seatPrices(rules, session.format, seat.kind, weekday, vip)[ticketType];
      if (price === undefined) throw new BusinessError('PRICE_NOT_DEFINED', 'Este tipo de bilhete não está à venda para esta sessão.');
      return { seatId, ticketType, price };
    });

    const wanted = new Map<string, number>();
    for (const s of dto.snacks ?? []) wanted.set(s.snackId, (wanted.get(s.snackId) ?? 0) + s.quantity);
    const found = wanted.size
      ? await this.prisma.snack.findMany({ where: { id: { in: [...wanted.keys()] }, cinemaId: session.room.cinemaId, active: true }, orderBy: { id: 'asc' } })
      : [];
    if (found.length !== wanted.size) throw notFound('Produto');
    const snacks = found.map((s) => ({ snackId: s.id, quantity: wanted.get(s.id)!, unitPrice: s.price }));

    const subtotal = items.reduce((sum, i) => sum + i.price, 0) + snacks.reduce((sum, s) => sum + s.unitPrice * s.quantity, 0);
    return { hold, session, items, snacks, subtotal, total: subtotal }; // RN-23: sem taxa de serviço
  }

  private async load(user: Principal, sessionId: string) {
    const session = await this.prisma.session.findFirst({
      where: { id: sessionId, status: { in: ['PUBLISHED', 'SOLD_OUT'] } },
      include: { movie: true, room: { include: { cinema: true, seats: { orderBy: [{ y: 'asc' }, { x: 'asc' }] } } } },
    });
    if (!session || (user.role !== 'ADMIN' && session.room.cinemaId !== user.cinemaId)) throw notFound('Sessão');
    return session;
  }

  private async freeCode() {
    for (;;) {
      const code = newCode();
      if (!(await this.prisma.order.count({ where: { code } }))) return code;
    }
  }
}

const isOpen = (startsAt: Date) => Date.now() < startsAt.getTime() + BOX_OFFICE_CLOSE_AFTER_START_MIN * MINUTE_MS;

function assertOpen(startsAt: Date) {
  if (!isOpen(startsAt)) {
    throw new BusinessError('SALES_CLOSED', `A bilheteira só vende até ${BOX_OFFICE_CLOSE_AFTER_START_MIN} minutos depois do início.`); // RN-03
  }
}

/** Troco do pagamento em dinheiro; null para TPA. */
function cashChange(method: PaymentMethod, received: number | undefined, total: number) {
  if (method !== 'CASH' || received === undefined) return null;
  if (received < total) throw new BusinessError('CASH_SHORT', 'O valor recebido é inferior ao total.');
  return received - total;
}

/** RN-61: ocupa o stock do dia; falha se esgotou. */
async function takeStock(tx: Tx, snackId: string, quantity: number, startsAt: Date) {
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
    throw new BusinessError('SNACK_OUT_OF_STOCK', 'Um dos produtos esgotou. Retira-o para continuar.', HttpStatus.CONFLICT, { snackId });
  }
}
