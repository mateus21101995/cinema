import { Body, Controller, Delete, Get, HttpCode, Injectable, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiTags, PartialType } from '@nestjs/swagger';
import { Format, SeatKind, type SessionStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { AuditService } from '../../audit/audit.service.js';
import { Auth, cinemaScope, CurrentUser } from '../../auth/auth.guard.js';
import { BACKOFFICE_ROLES, type Principal } from '../../auth/principal.js';
import { notFound } from '../../common/errors.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { ADMIN_ONLY, BACKOFFICE, conflict, invalid, ownCinemaOr404, PROGRAMMING, Trim } from './common.js';
import { diffLayout, generateGrid, label, type SeatInput, validateLayout } from './layout.js';

// --- DTOs ------------------------------------------------------------------

export class CinemaDto {
  @Trim()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name: string;

  @Trim()
  @IsString()
  @MinLength(2)
  @MaxLength(250)
  address: string;

  @Trim()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  city: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsLatitude()
  lat?: number | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsLongitude()
  lng?: number | null;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdateCinemaDto extends PartialType(CinemaDto) {}

export class SeatDto implements SeatInput {
  @IsOptional()
  @IsString()
  id?: string;

  @Trim()
  @IsString()
  @MaxLength(2)
  row: string;

  @IsInt()
  number: number;

  @IsInt()
  x: number;

  @IsInt()
  y: number;

  @IsEnum(SeatKind)
  kind: SeatKind;
}

export class LayoutDto {
  @IsArray()
  @ArrayMaxSize(1200)
  @ValidateNested({ each: true })
  @Type(() => SeatDto)
  seats: SeatDto[];
}

export class GridDto {
  @IsInt()
  @Min(1)
  @Max(26)
  rows: number;

  @IsInt()
  @Min(1)
  @Max(40)
  perRow: number;

  /** Corredor depois destes números de lugar (ex.: [4, 14]). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @IsInt({ each: true })
  aisleAfter?: number[];
}

export class RoomDto {
  @IsString()
  cinemaId: string;

  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name: string;

  @IsArray()
  @ArrayMinSize(1)
  @IsEnum(Format, { each: true })
  formats: Format[];

  /** RN-14: activa por omissão; o gestor pode desligar por sala. */
  @IsOptional()
  @IsBoolean()
  noSingleGap?: boolean;

  /** Grelha inicial (opcional). O mapa edita-se depois em /rooms/:id/layout. */
  @IsOptional()
  @ValidateNested()
  @Type(() => GridDto)
  grid?: GridDto;
}

export class UpdateRoomDto {
  @IsOptional()
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name?: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @IsEnum(Format, { each: true })
  formats?: Format[];

  @IsOptional()
  @IsBoolean()
  noSingleGap?: boolean;
}

export class RoomsQuery {
  @IsOptional()
  @IsString()
  cinemaId?: string;
}

const FORMAT_LABEL: Record<Format, string> = { F2D: '2D', F3D: '3D', VIP: 'VIP' };
/** Sessões que ainda contam: não canceladas e não terminadas. */
const LIVE = { status: { in: ['DRAFT', 'PUBLISHED', 'SOLD_OUT'] as SessionStatus[] } };

// --- serviço ---------------------------------------------------------------

@Injectable()
export class AdminCinemasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async cinemas(user: Principal) {
    const scope = cinemaScope(user);
    const cinemas = await this.prisma.cinema.findMany({
      where: scope ? { id: scope } : {},
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
      include: {
        rooms: {
          orderBy: { name: 'asc' },
          include: { _count: { select: { seats: { where: { kind: { not: 'BLOCKED' } } } } } },
        },
      },
    });
    return cinemas.map(({ rooms, ...c }) => ({
      ...c,
      rooms: rooms.map(({ _count, ...r }) => ({ ...r, capacity: _count.seats })),
    }));
  }

  async createCinema(dto: CinemaDto, actor: Principal) {
    return this.prisma.$transaction(async (tx) => {
      const cinema = await tx.cinema.create({ data: { name: dto.name, address: dto.address, city: dto.city, lat: dto.lat, lng: dto.lng, active: dto.active ?? true } });
      await this.audit.log(actor, { action: 'cinema.create', entity: 'Cinema', entityId: cinema.id, after: cinema, cinemaId: cinema.id }, tx);
      return cinema;
    });
  }

  async updateCinema(id: string, dto: UpdateCinemaDto, actor: Principal) {
    const before = await this.prisma.cinema.findUnique({ where: { id } });
    if (!before) throw notFound('Cinema');
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.cinema.update({ where: { id }, data: dto });
      await this.audit.log(actor, { action: 'cinema.update', entity: 'Cinema', entityId: id, before, after, cinemaId: id }, tx);
      return after;
    });
  }

  // --- salas ---------------------------------------------------------------

  async rooms(user: Principal, cinemaId?: string) {
    const scope = cinemaScope(user, cinemaId);
    const rooms = await this.prisma.room.findMany({
      where: scope ? { cinemaId: scope } : {},
      orderBy: [{ cinema: { name: 'asc' } }, { name: 'asc' }],
      include: {
        cinema: { select: { id: true, name: true } },
        _count: { select: { seats: { where: { kind: { not: 'BLOCKED' } } }, sessions: { where: { ...LIVE, startsAt: { gt: new Date() } } } } },
      },
    });
    return rooms.map(({ _count, ...r }) => ({ ...r, capacity: _count.seats, upcomingSessions: _count.sessions }));
  }

  async room(id: string, user: Principal) {
    const room = await this.prisma.room.findUnique({
      where: { id },
      include: { cinema: { select: { id: true, name: true } }, seats: { orderBy: [{ y: 'asc' }, { x: 'asc' }] } },
    });
    if (!room) throw notFound('Sala');
    ownCinemaOr404(user, room.cinemaId, 'Sala');
    const { sold, history } = await this.seatLocks(id);
    return {
      ...room,
      seats: room.seats.map(({ roomId: _r, ...s }) => ({ ...s, locked: sold.has(s.id), hasHistory: history.has(s.id) })),
    };
  }

  async createRoom(dto: RoomDto, actor: Principal) {
    cinemaScope(actor, dto.cinemaId);
    const cinema = await this.prisma.cinema.findUnique({ where: { id: dto.cinemaId } });
    if (!cinema) throw notFound('Cinema');
    await this.uniqueName(dto.cinemaId, dto.name);
    const seats = dto.grid ? generateGrid(dto.grid.rows, dto.grid.perRow, dto.grid.aisleAfter) : [];
    const problems = validateLayout(seats);
    if (problems.length) throw invalid('INVALID_LAYOUT', problems[0].message, { problems });
    return this.prisma.$transaction(async (tx) => {
      const room = await tx.room.create({
        data: {
          cinemaId: dto.cinemaId,
          name: dto.name,
          formats: [...new Set(dto.formats)],
          noSingleGap: dto.noSingleGap ?? true,
          seats: { create: seats },
        },
      });
      await this.audit.log(actor, { action: 'room.create', entity: 'Room', entityId: room.id, after: { ...room, seats: seats.length }, cinemaId: room.cinemaId }, tx);
      return room;
    });
  }

  async updateRoom(id: string, dto: UpdateRoomDto, actor: Principal) {
    const before = await this.prisma.room.findUnique({ where: { id } });
    if (!before) throw notFound('Sala');
    ownCinemaOr404(actor, before.cinemaId, 'Sala');
    if (dto.name && dto.name !== before.name) await this.uniqueName(before.cinemaId, dto.name);
    if (dto.formats) {
      // RN-01: não se tira um formato que ainda tem sessões marcadas nesta sala.
      const removed = before.formats.filter((f) => !dto.formats!.includes(f));
      const blocking = removed.length
        ? await this.prisma.session.count({ where: { roomId: id, format: { in: removed }, ...LIVE, startsAt: { gt: new Date() } } })
        : 0;
      if (blocking) {
        throw conflict(
          'FORMAT_IN_USE',
          `Há ${blocking} sessões futuras em ${removed.map((f) => FORMAT_LABEL[f]).join(', ')} nesta sala. Cancela-as ou muda-as antes de retirar o formato.`,
        );
      }
    }
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.room.update({
        where: { id },
        data: { name: dto.name, formats: dto.formats && [...new Set(dto.formats)], noSingleGap: dto.noSingleGap },
      });
      await this.audit.log(actor, { action: 'room.update', entity: 'Room', entityId: id, before, after, cinemaId: before.cinemaId }, tx);
      return after;
    });
  }

  /**
   * Grava o mapa de lugares. Lugares com bilhetes vendidos para sessões futuras não mudam
   * nem saem; lugares com histórico de vendas não podem ser apagados (ficam bloqueados).
   */
  async saveLayout(id: string, dto: LayoutDto, actor: Principal) {
    const room = await this.prisma.room.findUnique({ where: { id }, include: { seats: true } });
    if (!room) throw notFound('Sala');
    ownCinemaOr404(actor, room.cinemaId, 'Sala');
    const next = dto.seats.map((s) => ({ id: s.id, row: s.row.toUpperCase(), number: s.number, x: s.x, y: s.y, kind: s.kind }));
    const { sold, history } = await this.seatLocks(id);
    const diff = diffLayout(room.seats, next, sold, history);
    if (diff.problems.length) {
      const code = diff.problems.some((p) => p.code === 'SEAT_SOLD') ? 'SEATS_SOLD' : 'INVALID_LAYOUT';
      const message =
        diff.problems.length === 1
          ? diff.problems[0].message
          : `${diff.problems[0].message} (e mais ${diff.problems.length - 1} problemas)`;
      throw conflict(code, message, { problems: diff.problems });
    }

    await this.prisma.$transaction(async (tx) => {
      if (diff.remove.length) await tx.seat.deleteMany({ where: { id: { in: diff.remove.map((s) => s.id) } } });
      // Duas fases para poder trocar lugares de sítio sem violar as chaves únicas.
      for (const [i, s] of diff.update.entries()) {
        await tx.seat.update({ where: { id: s.id }, data: { row: `~${i}`, number: 1000 + i, x: -1 - i, y: -1 } });
      }
      for (const s of diff.update) {
        await tx.seat.update({ where: { id: s.id }, data: { row: s.row, number: s.number, x: s.x, y: s.y, kind: s.kind } });
      }
      if (diff.create.length) await tx.seat.createMany({ data: diff.create.map((s) => ({ ...s, roomId: id })) });
      await this.audit.log(
        actor,
        {
          action: 'room.layout',
          entity: 'Room',
          entityId: id,
          before: { seats: room.seats.length, changed: diff.update.map((s) => label(room.seats.find((o) => o.id === s.id)!)), removed: diff.remove.map(label) },
          after: { seats: room.seats.length - diff.remove.length + diff.create.length, changed: diff.update.map(label), added: diff.create.map(label) },
          cinemaId: room.cinemaId,
        },
        tx,
      );
    });
    return this.room(id, actor);
  }

  async removeRoom(id: string, actor: Principal) {
    const room = await this.prisma.room.findUnique({ where: { id } });
    if (!room) throw notFound('Sala');
    ownCinemaOr404(actor, room.cinemaId, 'Sala');
    const sessions = await this.prisma.session.count({ where: { roomId: id } });
    if (sessions) throw conflict('ROOM_HAS_SESSIONS', `Esta sala tem ${sessions} sessões (incluindo antigas) e não pode ser apagada.`);
    await this.prisma.$transaction(async (tx) => {
      await tx.seat.deleteMany({ where: { roomId: id } });
      await tx.room.delete({ where: { id } });
      await this.audit.log(actor, { action: 'room.delete', entity: 'Room', entityId: id, before: room, cinemaId: room.cinemaId }, tx);
    });
  }

  /** Lugares vendidos em sessões que ainda não terminaram, e lugares com qualquer pedido. */
  private async seatLocks(roomId: string) {
    const [sold, history] = await Promise.all([
      this.prisma.soldSeat.findMany({
        where: { seat: { roomId }, session: { endsAt: { gt: new Date() }, status: { not: 'CANCELLED' } } },
        select: { seatId: true },
        distinct: ['seatId'],
      }),
      this.prisma.orderItem.findMany({ where: { seat: { roomId } }, select: { seatId: true }, distinct: ['seatId'] }),
    ]);
    return { sold: new Set(sold.map((s) => s.seatId)), history: new Set(history.map((s) => s.seatId)) };
  }

  private async uniqueName(cinemaId: string, name: string) {
    const taken = await this.prisma.room.findFirst({ where: { cinemaId, name: { equals: name, mode: 'insensitive' } } });
    if (taken) throw conflict('ROOM_NAME_TAKEN', `Já existe uma sala "${taken.name}" neste cinema.`);
  }
}

// --- controladores ---------------------------------------------------------

@ApiTags('Backoffice: cinemas e salas')
@Controller('admin/cinemas')
export class AdminCinemasController {
  constructor(private readonly service: AdminCinemasService) {}

  /** Leitura para todo o backoffice (filtros); cada um só vê o seu cinema. */
  @Get()
  @Auth({ audience: BACKOFFICE, roles: BACKOFFICE_ROLES })
  list(@CurrentUser() user: Principal) {
    return this.service.cinemas(user);
  }

  @Post()
  @Auth({ audience: BACKOFFICE, roles: ADMIN_ONLY })
  create(@Body() dto: CinemaDto, @CurrentUser() user: Principal) {
    return this.service.createCinema(dto, user);
  }

  @Patch(':id')
  @Auth({ audience: BACKOFFICE, roles: ADMIN_ONLY })
  update(@Param('id') id: string, @Body() dto: UpdateCinemaDto, @CurrentUser() user: Principal) {
    return this.service.updateCinema(id, dto, user);
  }
}

@ApiTags('Backoffice: cinemas e salas')
@Controller('admin/rooms')
export class AdminRoomsController {
  constructor(private readonly service: AdminCinemasService) {}

  @Get()
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  list(@Query() q: RoomsQuery, @CurrentUser() user: Principal) {
    return this.service.rooms(user, q.cinemaId);
  }

  @Get(':id')
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  get(@Param('id') id: string, @CurrentUser() user: Principal) {
    return this.service.room(id, user);
  }

  @Post()
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  create(@Body() dto: RoomDto, @CurrentUser() user: Principal) {
    return this.service.createRoom(dto, user);
  }

  @Patch(':id')
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  update(@Param('id') id: string, @Body() dto: UpdateRoomDto, @CurrentUser() user: Principal) {
    return this.service.updateRoom(id, dto, user);
  }

  @Get(':id/layout')
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  layout(@Param('id') id: string, @CurrentUser() user: Principal) {
    return this.service.room(id, user);
  }

  @Put(':id/layout')
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  saveLayout(@Param('id') id: string, @Body() dto: LayoutDto, @CurrentUser() user: Principal) {
    return this.service.saveLayout(id, dto, user);
  }

  @Delete(':id')
  @HttpCode(204)
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  remove(@Param('id') id: string, @CurrentUser() user: Principal) {
    return this.service.removeRoom(id, user);
  }
}

