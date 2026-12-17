import { Injectable } from '@nestjs/common';
import type { Format, Movie, Prisma } from '@prisma/client';
import { notFound } from '../common/errors.js';
import { DAY_MS, luandaDay, luandaDayRange, luandaWeekday, MINUTE_MS } from '../common/luanda.js';
import { PrismaService } from '../infra/prisma.service.js';
import { SettingsService } from '../infra/settings.service.js';
import { priceTable } from '../pricing/pricing.js';
import { HoldStore } from '../seats/hold.store.js';

export interface SessionFilter {
  movie?: string;
  cinema?: string;
  date?: string;
  format?: Format;
}

/** Minúsculas e sem acentos, para "accao" encontrar "Acção". */
const plain = (text: string) =>
  text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

const matches = (movie: Pick<Movie, 'title' | 'genres' | 'cast'>, q?: string) =>
  !q || [movie.title, ...movie.genres, ...movie.cast].some((t) => plain(t).includes(plain(q)));

@Injectable()
export class CatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly holds: HoldStore,
  ) {}

  /** "Avisar-me": regista o email (uma vez por filme). Se a venda já abriu, diz isso em vez de registar. */
  async comingSoonAlert(movieId: string, email: string) {
    const movie = await this.prisma.movie.findFirst({ where: { id: movieId, active: true } });
    if (!movie) throw notFound('Filme');
    const onSale = await this.prisma.session.count({
      where: { movieId, status: { in: ['PUBLISHED', 'SOLD_OUT'] }, startsAt: { gt: new Date() } },
    });
    if (onSale) return { onSale: true, slug: movie.slug };
    await this.prisma.comingSoonAlert.upsert({
      where: { movieId_email: { movieId, email } },
      create: { movieId, email },
      update: { notifiedAt: null },
    });
    return { onSale: false, slug: movie.slug };
  }

  cinemas() {
    return this.prisma.cinema.findMany({
      where: { active: true },
      orderBy: { name: 'asc' },
      include: {
        rooms: {
          orderBy: { name: 'asc' },
          select: {
            id: true,
            name: true,
            formats: true,
            _count: { select: { seats: { where: { kind: { not: 'BLOCKED' } } } } },
          },
        },
      },
    });
  }

  async movies(filter: SessionFilter & { status: 'now' | 'soon'; q?: string }) {
    if (filter.status === 'soon') {
      const soon = await this.prisma.movie.findMany({
        where: { releaseDate: { gt: new Date() }, active: true },
        orderBy: { releaseDate: 'asc' },
      });
      return soon.filter((m) => matches(m, filter.q));
    }

    const day = filter.date ?? luandaDay(new Date());
    const where = await this.sessionWhere({ ...filter, date: filter.date ? day : undefined });
    // Sem data escolhida, o filme está em exibição se tiver sessões nos próximos 7 dias.
    if (!filter.date) where.startsAt = { ...(where.startsAt as object), lt: new Date(Date.now() + 7 * DAY_MS) };

    const movies = await this.prisma.movie.findMany({
      where: { releaseDate: { lte: new Date() }, active: true, sessions: { some: where } },
      orderBy: [{ featured: 'desc' }, { releaseDate: 'desc' }],
      include: {
        sessions: {
          where,
          orderBy: { startsAt: 'asc' },
          take: 3,
          select: { id: true, startsAt: true, format: true },
        },
      },
    });
    return movies
      .filter((m) => matches(m, filter.q))
      .map(({ sessions, ...movie }) => ({ ...movie, nextSessions: sessions }));
  }

  async movie(slug: string) {
    const movie = await this.prisma.movie.findUnique({ where: { slug } });
    if (!movie || !movie.active) throw notFound('Filme'); // filmes desactivados no backoffice não aparecem
    return movie;
  }

  /** Sessões com ocupação e preço "desde". */
  async sessions(filter: SessionFilter) {
    const sessions = await this.prisma.session.findMany({
      where: await this.sessionWhere(filter),
      orderBy: { startsAt: 'asc' },
      take: 500,
      include: {
        movie: { select: { title: true, slug: true } },
        soldSeats: { select: { seatId: true } },
        room: {
          select: {
            name: true,
            cinema: { select: { id: true, name: true, address: true, priceRules: true } },
            seats: { where: { kind: { not: 'BLOCKED' } }, select: { id: true } },
          },
        },
      },
    });
    const almostFull = await this.settings.get('session.almostFullPercent');

    return Promise.all(
      sessions.map(async ({ soldSeats, room, ...s }) => {
        const sold = new Set(soldSeats.map((x) => x.seatId));
        const free = room.seats.map((x) => x.id).filter((id) => !sold.has(id));
        const held = await this.holds.heldSeats(s.id, free);
        const capacity = room.seats.length;
        const available = free.length - held.size;
        const { priceRules, ...cinema } = room.cinema;
        const inForce = priceRules
          .filter((r) => r.validFrom <= s.startsAt && (!r.validTo || r.validTo > s.startsAt))
          .sort((a, b) => a.validFrom.getTime() - b.validFrom.getTime());
        return {
          id: s.id,
          startsAt: s.startsAt,
          format: s.format,
          movie: s.movie,
          room: room.name,
          cinema,
          capacity,
          available,
          priceFrom: priceTable(inForce, s.format, luandaWeekday(s.startsAt)).NORMAL ?? null,
          // RN-06: conta vendidos e reservados
          availability:
            available <= 0
              ? 'SOLD_OUT'
              : (capacity - available) * 100 > almostFull * capacity
                ? 'ALMOST_FULL'
                : 'AVAILABLE',
        };
      }),
    );
  }

  /** Dia da semana com preço mais baixo, para o destaque da página inicial. */
  async weekdayOffer() {
    const now = new Date();
    return this.prisma.priceRule.findFirst({
      where: {
        weekday: { not: null },
        ticketType: 'NORMAL',
        validFrom: { lte: now },
        OR: [{ validTo: null }, { validTo: { gt: now } }],
      },
      orderBy: { amount: 'asc' },
      select: { weekday: true, format: true, amount: true },
    });
  }

  /** RN-05 e RN-03: só sessões publicadas e ainda à venda. */
  private async sessionWhere(filter: SessionFilter): Promise<Prisma.SessionWhereInput> {
    const minutes = await this.settings.get('sales.closeAfterStartMinutes');
    const openFrom = new Date(Date.now() - minutes * MINUTE_MS);
    const range = filter.date ? luandaDayRange(filter.date) : undefined;
    return {
      status: { in: ['PUBLISHED', 'SOLD_OUT'] },
      startsAt: {
        gt: openFrom,
        ...(range && { gte: range.gte, lt: range.lt }),
      },
      format: filter.format,
      movie: { slug: filter.movie, active: true },
      room: { cinema: { active: true, id: filter.cinema } },
    };
  }
}
