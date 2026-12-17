import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { BusinessError, notFound } from '../common/errors.js';
import { luandaWeekday, MINUTE_MS } from '../common/luanda.js';
import { PrismaService } from '../infra/prisma.service.js';
import { SettingsService } from '../infra/settings.service.js';
import { childAllowed, seatPrices } from '../pricing/pricing.js';
import { PricingService } from '../pricing/pricing.service.js';
import { OrderLifecycle } from '../orders/order-lifecycle.service.js';
import { RealtimePublisher } from '../realtime/realtime.publisher.js';
import { Hold, HoldStore } from './hold.store.js';
import { findSingleGaps } from './seat-rules.js';

@Injectable()
export class SeatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly holds: HoldStore,
    private readonly pricing: PricingService,
    private readonly lifecycle: OrderLifecycle,
    private readonly realtime: RealtimePublisher,
  ) {}

  async seatMap(sessionId: string, deviceId: string) {
    const session = await this.loadSession(sessionId);
    const seats = session.room.seats;
    const [sold, held, hold, rules, accessibleRestricted, serviceFee, maxSeats] = await Promise.all([
      this.soldSeats(sessionId),
      this.holds.heldSeats(sessionId, seats.map((s) => s.id)),
      this.holds.findByDevice(sessionId, deviceId),
      this.pricing.rules(session.room.cinemaId, session.startsAt),
      this.accessibleRestricted(session.startsAt),
      this.settings.get('order.serviceFee'),
      this.settings.get('order.maxSeats'),
    ]);
    const vip = await this.pricing.vipPolicy();
    const weekday = luandaWeekday(session.startsAt);
    const table = (kind: 'STANDARD' | 'VIP') => {
      const prices = seatPrices(rules, session.format, kind, weekday, vip);
      if (!childAllowed(session.movie.ageRating)) delete prices.CHILD;
      return prices;
    };

    const { movie, room } = session;
    return {
      session: {
        id: session.id,
        startsAt: session.startsAt,
        format: session.format,
        room: room.name,
        cinema: { id: room.cinema.id, name: room.cinema.name },
        movie: {
          title: movie.title,
          slug: movie.slug,
          ageRating: movie.ageRating,
          posterUrl: movie.posterUrl,
          language: movie.language,
        },
        onSale: await this.pricing.isOnSale(session),
      },
      seats: seats.map((s) => ({
        id: s.id,
        row: s.row,
        number: s.number,
        x: s.x,
        y: s.y,
        kind: s.kind,
        // RN-17: os bloqueados nunca aparecem como livres
        taken: s.kind === 'BLOCKED' || sold.has(s.id) || (held.has(s.id) && held.get(s.id) !== hold?.id),
      })),
      prices: { standard: table('STANDARD'), vip: table('VIP') },
      serviceFee,
      maxSeats,
      accessibleRestricted,
      hold: hold && { id: hold.id, seatIds: hold.seatIds, expiresAt: hold.expiresAt },
    };
  }

  async createHold(sessionId: string, seatIds: string[], deviceId: string, accessibleNeed: boolean) {
    const session = await this.loadSession(sessionId);
    if (!(await this.pricing.isOnSale(session))) {
      throw new BusinessError('SALES_CLOSED', 'A venda online para esta sessão está fechada.');
    }

    const selected = new Set(seatIds);
    const maxSeats = await this.settings.get('order.maxSeats');
    if (selected.size > maxSeats) {
      throw new BusinessError('TOO_MANY_SEATS', `Podes escolher até ${maxSeats} lugares. Para mais, compra na bilheteira.`);
    }

    const seats = session.room.seats;
    const chosen = seats.filter((s) => selected.has(s.id));
    if (chosen.length !== selected.size) throw notFound('Lugar');
    if (chosen.some((s) => s.kind === 'BLOCKED')) throw this.seatTaken();
    if (
      !accessibleNeed &&
      chosen.some((s) => s.kind === 'ACCESSIBLE') &&
      (await this.accessibleRestricted(session.startsAt))
    ) {
      throw new BusinessError('ACCESSIBLE_RESTRICTED', 'Este lugar está guardado para pessoas com mobilidade reduzida.');
    }

    const previous = await this.holds.findByDevice(sessionId, deviceId);

    if (session.room.noSingleGap) {
      const held = await this.holds.heldSeats(sessionId, seats.map((s) => s.id));
      const taken = await this.soldSeats(sessionId);
      for (const s of seats) if (s.kind === 'BLOCKED') taken.add(s.id);
      for (const [id, holder] of held) if (holder !== previous?.id) taken.add(id);
      const gaps = findSingleGaps(seats, taken, selected);
      if (gaps.length) {
        const labels = gaps.map((g) => `${g.row}${g.number}`);
        throw new BusinessError(
          'SINGLE_SEAT_GAP',
          `A tua escolha deixa um lugar isolado (${labels.join(', ')}). Escolhe lugares seguidos.`,
          HttpStatus.UNPROCESSABLE_ENTITY,
          { seats: labels },
        );
      }
    }

    // RN-13: a nova escolha substitui a anterior e o pedido que dela dependia.
    if (previous) await this.lifecycle.cancelForHold(previous.id);

    const minutes = await this.settings.get('hold.minutes');
    const hold: Hold = {
      id: randomUUID(),
      sessionId,
      deviceId,
      seatIds: [...selected],
      expiresAt: new Date(Date.now() + minutes * MINUTE_MS),
    };
    const result = await this.holds.acquire(hold);
    if ('takenSeatId' in result) throw this.seatTaken();

    // Só depois de ter os lugares no Redis é que a base de dados é conclusiva:
    // uma venda concorrente já teria de ter passado por esta mesma reserva.
    const alreadySold = await this.prisma.soldSeat.count({
      where: { sessionId, seatId: { in: hold.seatIds } },
    });
    if (alreadySold) {
      await this.holds.release(hold.id, sessionId, hold.seatIds);
      await this.realtime.session(sessionId, 'seats.released', result.released);
      throw this.seatTaken();
    }

    await this.realtime.session(sessionId, 'seats.released', result.released);
    await this.realtime.session(sessionId, 'seats.held', hold.seatIds);
    return { holdId: hold.id, seatIds: hold.seatIds, expiresAt: hold.expiresAt };
  }

  async releaseHold(holdId: string, deviceId: string) {
    const hold = await this.holds.get(holdId);
    if (!hold || hold.deviceId !== deviceId) throw notFound('Reserva');
    await this.lifecycle.cancelForHold(holdId);
    const released = await this.holds.release(holdId, hold.sessionId, hold.seatIds);
    await this.realtime.session(hold.sessionId, 'seats.released', released);
  }

  private seatTaken() {
    return new BusinessError(
      'SEAT_TAKEN',
      'Um dos lugares acabou de ser escolhido por outra pessoa. Escolhe outro.',
      HttpStatus.CONFLICT,
    );
  }

  private async loadSession(id: string) {
    const session = await this.prisma.session.findFirst({
      where: { id, status: { in: ['PUBLISHED', 'SOLD_OUT'] } },
      include: {
        movie: true,
        room: { include: { cinema: true, seats: { orderBy: [{ y: 'asc' }, { x: 'asc' }] } } },
      },
    });
    if (!session) throw notFound('Sessão');
    return session;
  }

  private async soldSeats(sessionId: string) {
    const rows = await this.prisma.soldSeat.findMany({ where: { sessionId }, select: { seatId: true } });
    return new Set(rows.map((r) => r.seatId));
  }

  /** RN-18 */
  private async accessibleRestricted(startsAt: Date) {
    const minutes = await this.settings.get('seats.accessibleReleaseMinutes');
    return Date.now() < startsAt.getTime() - minutes * MINUTE_MS;
  }
}
