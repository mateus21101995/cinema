import { randomUUID } from 'node:crypto';
import { Body, Controller, Delete, Get, HttpCode, Injectable, Logger, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Format, SessionStatus } from '@prisma/client';
import type { Prisma } from '@prisma/client';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { AuditService } from '../../audit/audit.service.js';
import { Auth, cinemaScope, CurrentUser } from '../../auth/auth.guard.js';
import type { Principal } from '../../auth/principal.js';
import { notFound } from '../../common/errors.js';
import { luandaDayRange } from '../../common/luanda.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { OrderLifecycle } from '../../orders/order-lifecycle.service.js';
import { RealtimePublisher } from '../../realtime/realtime.publisher.js';
import { RefundsService } from '../../refunds/refunds.service.js';
import { BACKOFFICE, conflict, invalid, ownCinemaOr404, PageQuery, page, paging, PROGRAMMING, sessionEnd, ToBool, Trim } from './common.js';
import { internalConflicts, type Interval, MAX_SERIES, overlaps, parseLocal, seriesStarts } from './session-rules.js';

const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const FORMAT_LABEL: Record<Format, string> = { F2D: '2D', F3D: '3D', VIP: 'VIP' };

/** Pedidos que ainda ocupam lugares (vendidos, a pagar ou reservados). */
const ACTIVE_ORDERS = ['PENDING', 'AWAITING_PAYMENT', 'PAID', 'ISSUED'] as const;
/** Sessões que ocupam a sala (RN-02). */
const OCCUPYING: SessionStatus[] = ['DRAFT', 'PUBLISHED', 'SOLD_OUT', 'FINISHED'];

// --- DTOs ------------------------------------------------------------------

export class SessionDto {
  @IsString()
  movieId: string;

  @IsString()
  roomId: string;

  @IsEnum(Format)
  format: Format;

  /** "AAAA-MM-DDTHH:mm" (hora de Luanda) ou ISO com fuso. */
  @Matches(DATE_TIME, { message: 'startsAt: data e hora inválidas' })
  startsAt: string;

  /** RN-05: começa em rascunho, a não ser que se publique já. */
  @IsOptional()
  @IsIn(['DRAFT', 'PUBLISHED'])
  status?: 'DRAFT' | 'PUBLISHED';
}

export class UpdateSessionDto {
  @IsOptional()
  @IsString()
  movieId?: string;

  @IsOptional()
  @IsString()
  roomId?: string;

  @IsOptional()
  @IsEnum(Format)
  format?: Format;

  @IsOptional()
  @Matches(DATE_TIME, { message: 'startsAt: data e hora inválidas' })
  startsAt?: string;

  @IsOptional()
  @IsIn(['DRAFT', 'PUBLISHED'])
  status?: 'DRAFT' | 'PUBLISHED';
}

export class BulkSessionsDto {
  @IsString()
  movieId: string;

  @IsString()
  roomId: string;

  @IsEnum(Format)
  format: Format;

  /** Primeiro e último dia (Luanda), inclusive. */
  @Matches(DAY)
  from: string;

  @Matches(DAY)
  to: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(12)
  @Matches(TIME, { each: true, message: 'times: horas no formato HH:mm' })
  times: string[];

  /** 0 = domingo … 6 = sábado. Vazio = todos os dias. */
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  weekdays?: number[];

  @IsOptional()
  @IsIn(['DRAFT', 'PUBLISHED'])
  status?: 'DRAFT' | 'PUBLISHED';

  /** Só calcula: devolve as sessões e os conflitos sem criar nada. */
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;

  /** Cria as que não têm conflito e salta as outras. */
  @IsOptional()
  @IsBoolean()
  skipConflicts?: boolean;
}

export class CancelSessionDto {
  @Trim()
  @IsString()
  @MinLength(3, { message: 'Indica o motivo do cancelamento.' })
  @MaxLength(500)
  reason: string;
}

export class SessionsQuery extends PageQuery {
  @IsOptional()
  @IsString()
  cinemaId?: string;

  @IsOptional()
  @IsString()
  roomId?: string;

  @IsOptional()
  @IsString()
  movieId?: string;

  @IsOptional()
  @IsEnum(SessionStatus)
  status?: SessionStatus;

  /** Dias de Luanda, inclusive. Sem datas: de hoje em diante. */
  @IsOptional()
  @Matches(DAY)
  from?: string;

  @IsOptional()
  @Matches(DAY)
  to?: string;

  @IsOptional()
  @ToBool()
  @IsBoolean()
  past?: boolean;
}

// --- serviço ---------------------------------------------------------------

interface Conflict {
  startsAt: Date;
  endsAt: Date;
  /** A sessão existente com que choca, ou outra sessão da própria série. */
  with: { id: string | null; movie: string; startsAt: Date; endsAt: Date; status: SessionStatus | 'NEW' };
}

@Injectable()
export class AdminSessionsService {
  private readonly logger = new Logger(AdminSessionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly refunds: RefundsService,
    private readonly lifecycle: OrderLifecycle,
    private readonly realtime: RealtimePublisher,
  ) {}

  async list(q: SessionsQuery, user: Principal) {
    const scope = cinemaScope(user, q.cinemaId);
    const p = paging(q, 100);
    const from = q.from ? luandaDayRange(q.from).gte : q.past ? undefined : new Date(Date.now() - 6 * 3_600_000);
    const to = q.to ? luandaDayRange(q.to).lt : undefined;
    const where: Prisma.SessionWhereInput = {
      roomId: q.roomId,
      movieId: q.movieId,
      status: q.status,
      startsAt: { gte: from, lt: to },
      room: scope ? { cinemaId: scope } : undefined,
    };
    const [rows, total] = await Promise.all([
      this.prisma.session.findMany({
        where,
        orderBy: { startsAt: 'asc' },
        skip: p.skip,
        take: p.take,
        include: {
          movie: { select: { id: true, title: true, durationMin: true, posterUrl: true } },
          room: {
            select: {
              id: true,
              name: true,
              cinema: { select: { id: true, name: true } },
              _count: { select: { seats: { where: { kind: { not: 'BLOCKED' } } } } },
            },
          },
          _count: { select: { soldSeats: true, orders: { where: { status: { in: [...ACTIVE_ORDERS] } } } } },
        },
      }),
      this.prisma.session.count({ where }),
    ]);
    const items = rows.map(({ room, _count, ...s }) => ({
      ...s,
      room: { id: room.id, name: room.name },
      cinema: room.cinema,
      capacity: room._count.seats,
      sold: _count.soldSeats,
      activeOrders: _count.orders,
    }));
    return page(items, total, p);
  }

  async get(id: string, user: Principal) {
    const session = await this.prisma.session.findUnique({
      where: { id },
      include: {
        movie: { select: { id: true, title: true, durationMin: true } },
        room: { select: { id: true, name: true, cinemaId: true, formats: true, cinema: { select: { id: true, name: true } } } },
        _count: { select: { soldSeats: true, orders: { where: { status: { in: [...ACTIVE_ORDERS] } } } } },
      },
    });
    if (!session) throw notFound('Sessão');
    ownCinemaOr404(user, session.room.cinemaId, 'Sessão');
    return session;
  }

  async create(dto: SessionDto, actor: Principal) {
    const { movie, room } = await this.load(dto.movieId, dto.roomId, actor);
    this.checkFormat(room, dto.format);
    const startsAt = parseLocal(dto.startsAt);
    this.checkFuture(startsAt);
    const slot = { startsAt, endsAt: sessionEnd(startsAt, movie.durationMin) };
    const conflicts = await this.conflicts(room.id, [slot]);
    if (conflicts.length) throw this.conflictError(conflicts);

    return this.prisma.$transaction(async (tx) => {
      const session = await tx.session.create({
        data: { movieId: movie.id, roomId: room.id, format: dto.format, ...slot, status: dto.status ?? 'DRAFT' },
      });
      await this.audit.log(actor, { action: 'session.create', entity: 'Session', entityId: session.id, after: session, cinemaId: room.cinemaId }, tx);
      return session;
    });
  }

  /** Série: ex.: todos os dias às 19:00 durante 2 semanas (cap. 3.5). */
  async bulk(dto: BulkSessionsDto, actor: Principal) {
    const { movie, room } = await this.load(dto.movieId, dto.roomId, actor);
    this.checkFormat(room, dto.format);
    if (dto.to < dto.from) throw invalid('INVALID_DATES', 'O último dia tem de ser igual ou depois do primeiro.');
    const starts = seriesStarts(dto);
    if (!starts.length) throw invalid('EMPTY_SERIES', 'Nenhum dia corresponde aos dias da semana escolhidos.');
    if (starts.length > MAX_SERIES) throw invalid('SERIES_TOO_LONG', `Uma série pode ter no máximo ${MAX_SERIES} sessões.`);
    const now = Date.now();
    const slots = starts.filter((s) => s.getTime() > now).map((startsAt) => ({ startsAt, endsAt: sessionEnd(startsAt, movie.durationMin) }));
    const past = starts.length - slots.length;

    const conflicts = await this.conflicts(room.id, slots);
    for (const [a, b] of internalConflicts(slots)) {
      conflicts.push({ ...slots[b], with: { id: null, movie: movie.title, ...slots[a], status: 'NEW' } });
    }
    conflicts.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
    const clash = new Set(conflicts.map((c) => c.startsAt.getTime()));
    const free = slots.filter((s) => !clash.has(s.startsAt.getTime()));
    const preview = { total: slots.length, past, creatable: free.length, sessions: slots.map((s) => ({ ...s, conflict: clash.has(s.startsAt.getTime()) })), conflicts };

    if (dto.dryRun) return { ...preview, created: 0 };
    if (conflicts.length && !dto.skipConflicts) throw this.conflictError(conflicts, slots.length);
    if (!free.length) throw invalid('EMPTY_SERIES', 'Não há sessões para criar.');

    const seriesId = randomUUID();
    const status = dto.status ?? 'DRAFT';
    await this.prisma.$transaction(async (tx) => {
      await tx.session.createMany({
        data: free.map((s) => ({ movieId: movie.id, roomId: room.id, format: dto.format, ...s, status, seriesId })),
      });
      await this.audit.log(
        actor,
        {
          action: 'session.bulk',
          entity: 'Session',
          entityId: seriesId,
          after: { movie: movie.title, room: room.name, format: dto.format, from: dto.from, to: dto.to, times: dto.times, weekdays: dto.weekdays, status, created: free.length, skipped: conflicts.length },
          cinemaId: room.cinemaId,
        },
        tx,
      );
    });
    return { ...preview, created: free.length, seriesId };
  }

  async update(id: string, dto: UpdateSessionDto, actor: Principal) {
    const before = await this.get(id, actor);
    if (before.status === 'CANCELLED' || before.status === 'FINISHED') {
      throw conflict('SESSION_CLOSED', 'Esta sessão já foi cancelada ou terminou e não pode ser alterada.');
    }
    const startsAt = dto.startsAt ? parseLocal(dto.startsAt) : before.startsAt;
    const moved =
      (dto.roomId !== undefined && dto.roomId !== before.roomId) ||
      (dto.format !== undefined && dto.format !== before.format) ||
      (dto.movieId !== undefined && dto.movieId !== before.movieId) ||
      startsAt.getTime() !== before.startsAt.getTime();
    const hasOrders = before._count.orders > 0 || before._count.soldSeats > 0;

    // RN-04: com bilhetes vendidos só pode ser cancelada.
    if (moved && hasOrders) {
      throw conflict(
        'SESSION_HAS_SALES',
        'Esta sessão já tem bilhetes vendidos ou reservados: não pode mudar de filme, sala, hora ou formato. Só pode ser cancelada.',
      );
    }
    if (dto.status === 'DRAFT' && before.status !== 'DRAFT' && hasOrders) {
      throw conflict('SESSION_HAS_SALES', 'Esta sessão já tem bilhetes vendidos e não pode voltar a rascunho.');
    }

    const data: Prisma.SessionUncheckedUpdateInput = {};
    if (moved) {
      const { movie, room } = await this.load(dto.movieId ?? before.movieId, dto.roomId ?? before.roomId, actor);
      const format = dto.format ?? before.format;
      this.checkFormat(room, format);
      this.checkFuture(startsAt);
      const slot = { startsAt, endsAt: sessionEnd(startsAt, movie.durationMin) };
      const conflicts = await this.conflicts(room.id, [slot], id);
      if (conflicts.length) throw this.conflictError(conflicts);
      Object.assign(data, { movieId: movie.id, roomId: room.id, format, ...slot });
    }
    if (dto.status && dto.status !== before.status) {
      if (dto.status === 'PUBLISHED' && before.status !== 'DRAFT') {
        throw conflict('INVALID_STATUS', 'Só uma sessão em rascunho pode ser publicada.');
      }
      if (dto.status === 'PUBLISHED') this.checkFuture(startsAt);
      data.status = dto.status;
    }
    if (!Object.keys(data).length) return before;

    return this.prisma.$transaction(async (tx) => {
      const after = await tx.session.update({ where: { id }, data });
      const { movie: _m, room: _r, _count: _c, ...plain } = before;
      await this.audit.log(
        actor,
        { action: data.status === 'PUBLISHED' && !moved ? 'session.publish' : 'session.update', entity: 'Session', entityId: id, before: plain, after, cinemaId: before.room.cinemaId },
        tx,
      );
      return after;
    });
  }

  /** Só se apaga um rascunho sem pedidos; o resto cancela-se. */
  async remove(id: string, actor: Principal) {
    const before = await this.get(id, actor);
    const orders = await this.prisma.order.count({ where: { sessionId: id } });
    if (before.status !== 'DRAFT' || orders) {
      throw conflict('SESSION_NOT_DRAFT', 'Só é possível apagar sessões em rascunho e sem pedidos. Esta tem de ser cancelada.');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.session.delete({ where: { id } });
      const { movie: _m, room: _r, _count: _c, ...plain } = before;
      await this.audit.log(actor, { action: 'session.delete', entity: 'Session', entityId: id, before: plain, cinemaId: before.room.cinemaId }, tx);
    });
  }

  /**
   * RN-45: o cinema cancela a sessão. Fecha logo a venda (estado CANCELADA), reembolsa na
   * totalidade cada pedido pago (taxa e snacks incluídos) e cancela os pedidos por pagar.
   */
  async cancel(id: string, reason: string, actor: Principal) {
    const before = await this.get(id, actor);
    if (before.status === 'CANCELLED') throw conflict('ALREADY_CANCELLED', 'Esta sessão já foi cancelada.');
    if (before.status === 'FINISHED' || before.endsAt <= new Date()) {
      throw conflict('SESSION_CLOSED', 'Esta sessão já terminou e não pode ser cancelada.');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.session.update({ where: { id }, data: { status: 'CANCELLED', cancelReason: reason, cancelledAt: new Date() } });
      const { movie: _m, room: _r, _count: _c, ...plain } = before;
      await this.audit.log(
        actor,
        { action: 'session.cancel', entity: 'Session', entityId: id, before: { status: plain.status }, after: { status: 'CANCELLED' }, reason, cinemaId: before.room.cinemaId },
        tx,
      );
    });

    const orders = await this.prisma.order.findMany({
      where: { sessionId: id, status: { in: [...ACTIVE_ORDERS] } },
      select: { id: true, code: true, status: true, holdId: true, sessionId: true },
    });
    const result = { refunded: 0, cancelled: 0, failed: [] as { code: string; message: string }[] };
    for (const order of orders) {
      try {
        if (order.status === 'PAID' || order.status === 'ISSUED') {
          await this.refunds.cancelOrder(order.id, reason, { kind: 'SESSION_CANCELLED', actor });
          result.refunded += 1;
        } else {
          const from = order.status as 'PENDING' | 'AWAITING_PAYMENT';
          const closed = await this.prisma.$transaction((tx) => this.lifecycle.closeUnpaid(tx, order.id, from, 'CANCELLED'));
          if (closed) {
            await this.prisma.order.update({ where: { id: order.id }, data: { cancelReason: reason, cancelledAt: new Date() } });
            await this.lifecycle.releaseSeats(order);
            result.cancelled += 1;
          }
        }
      } catch (error) {
        // Um pedido que falha não impede os outros; fica no relatório para tratar em Vendas.
        this.logger.error(`Cancelar ${order.code}: ${error instanceof Error ? error.message : String(error)}`);
        result.failed.push({ code: order.code, message: error instanceof Error ? error.message : 'Erro' });
      }
    }
    await this.realtime.cinema('admin', before.room.cinemaId, 'session.cancelled', { sessionId: id, ...result });
    return { id, status: 'CANCELLED' as const, ...result };
  }

  // --- regras --------------------------------------------------------------

  private async load(movieId: string, roomId: string, actor: Principal) {
    const [movie, room] = await Promise.all([
      this.prisma.movie.findUnique({ where: { id: movieId } }),
      this.prisma.room.findUnique({ where: { id: roomId }, include: { cinema: { select: { active: true } } } }),
    ]);
    if (!room) throw notFound('Sala');
    ownCinemaOr404(actor, room.cinemaId, 'Sala');
    if (!movie) throw notFound('Filme');
    if (!movie.active) throw invalid('MOVIE_INACTIVE', 'Este filme está desactivado. Activa-o antes de marcar sessões.');
    return { movie, room };
  }

  /** RN-01 */
  private checkFormat(room: { formats: Format[]; name: string }, format: Format) {
    if (!room.formats.includes(format)) {
      throw invalid(
        'FORMAT_NOT_SUPPORTED',
        `A ${room.name} não suporta ${FORMAT_LABEL[format]}. Formatos desta sala: ${room.formats.map((f) => FORMAT_LABEL[f]).join(', ')}.`,
      );
    }
  }

  private checkFuture(startsAt: Date) {
    if (Number.isNaN(startsAt.getTime())) throw invalid('INVALID_DATE', 'Data e hora inválidas.');
    if (startsAt.getTime() <= Date.now()) throw invalid('SESSION_IN_PAST', 'A sessão tem de começar no futuro.');
  }

  /** RN-02: sessões da sala (não canceladas) que chocam com os intervalos pedidos. */
  private async conflicts(roomId: string, slots: Interval[], excludeId?: string): Promise<Conflict[]> {
    if (!slots.length) return [];
    const min = new Date(Math.min(...slots.map((s) => s.startsAt.getTime())));
    const max = new Date(Math.max(...slots.map((s) => s.endsAt.getTime())));
    const existing = await this.prisma.session.findMany({
      where: { roomId, id: excludeId ? { not: excludeId } : undefined, status: { in: OCCUPYING }, startsAt: { lt: max }, endsAt: { gt: min } },
      include: { movie: { select: { title: true } } },
      orderBy: { startsAt: 'asc' },
    });
    const out: Conflict[] = [];
    for (const slot of slots) {
      const other = existing.find((e) => overlaps(slot, e));
      if (other) {
        out.push({ ...slot, with: { id: other.id, movie: other.movie.title, startsAt: other.startsAt, endsAt: other.endsAt, status: other.status } });
      }
    }
    return out;
  }

  private conflictError(conflicts: Conflict[], total = 1) {
    const first = conflicts[0];
    const message =
      total === 1
        ? `A sala está ocupada: choca com "${first.with.movie}" (com os 20 minutos de limpeza).`
        : `${conflicts.length} de ${total} sessões chocam com outras sessões da sala (com os 20 minutos de limpeza).`;
    return conflict('SESSION_CONFLICT', message, { conflicts });
  }
}

// --- controlador -----------------------------------------------------------

@ApiTags('Backoffice: sessões')
@Controller('admin/sessions')
export class AdminSessionsController {
  constructor(private readonly sessions: AdminSessionsService) {}

  @Get()
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  list(@Query() q: SessionsQuery, @CurrentUser() user: Principal) {
    return this.sessions.list(q, user);
  }

  @Get(':id')
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  get(@Param('id') id: string, @CurrentUser() user: Principal) {
    return this.sessions.get(id, user);
  }

  @Post()
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  create(@Body() dto: SessionDto, @CurrentUser() user: Principal) {
    return this.sessions.create(dto, user);
  }

  @Post('bulk')
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  bulk(@Body() dto: BulkSessionsDto, @CurrentUser() user: Principal) {
    return this.sessions.bulk(dto, user);
  }

  @Patch(':id')
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  update(@Param('id') id: string, @Body() dto: UpdateSessionDto, @CurrentUser() user: Principal) {
    return this.sessions.update(id, dto, user);
  }

  @Delete(':id')
  @HttpCode(204)
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  remove(@Param('id') id: string, @CurrentUser() user: Principal) {
    return this.sessions.remove(id, user);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  cancel(@Param('id') id: string, @Body() dto: CancelSessionDto, @CurrentUser() user: Principal) {
    return this.sessions.cancel(id, dto.reason, user);
  }
}

