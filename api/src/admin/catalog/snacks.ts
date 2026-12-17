import { Body, Controller, Delete, Get, Injectable, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiTags, OmitType, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { AuditService } from '../../audit/audit.service.js';
import { Auth, cinemaScope, CurrentUser } from '../../auth/auth.guard.js';
import type { Principal } from '../../auth/principal.js';
import { notFound } from '../../common/errors.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { stockDay } from '../../orders/order-lifecycle.service.js';
import { BACKOFFICE, ownCinemaOr404, PROGRAMMING, ToBool, Trim } from './common.js';

/**
 * Produtos e combos do bar, por cinema (cap. 3.5). Um combo é um produto cuja descrição
 * diz o que inclui (o modelo de dados não tem composição de combos).
 */
export class SnackDto {
  @IsString()
  cinemaId: string;

  @Trim()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name: string;

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(200)
  description?: string;

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(16)
  emoji?: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  price: number;

  /** RN-61: unidades por dia; null = sem limite. */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100_000)
  dailyStock?: number | null;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdateSnackDto extends PartialType(OmitType(SnackDto, ['cinemaId'] as const)) {}

export class SnacksQuery {
  @IsOptional()
  @IsString()
  cinemaId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  q?: string;

  @IsOptional()
  @ToBool()
  @IsBoolean()
  active?: boolean;
}

@Injectable()
export class AdminSnacksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(q: SnacksQuery, user: Principal) {
    const scope = cinemaScope(user, q.cinemaId);
    const today = stockDay(new Date());
    const snacks = await this.prisma.snack.findMany({
      where: {
        cinemaId: scope ?? undefined,
        active: q.active,
        ...(q.q && { name: { contains: q.q, mode: 'insensitive' } }),
      },
      orderBy: [{ cinemaId: 'asc' }, { active: 'desc' }, { name: 'asc' }],
      include: { cinema: { select: { name: true } }, usage: { where: { day: today } }, _count: { select: { orders: true } } },
    });
    return {
      items: snacks.map(({ usage, cinema, _count, ...s }) => ({
        ...s,
        cinemaName: cinema.name,
        usedToday: usage[0]?.used ?? 0,
        // RN-61: ao esgotar deixa de aparecer no site
        availableToday: s.dailyStock === null ? null : Math.max(0, s.dailyStock - (usage[0]?.used ?? 0)),
        sold: _count.orders > 0,
      })),
    };
  }

  async create(dto: SnackDto, actor: Principal) {
    cinemaScope(actor, dto.cinemaId);
    if (!(await this.prisma.cinema.findUnique({ where: { id: dto.cinemaId } }))) throw notFound('Cinema');
    return this.prisma.$transaction(async (tx) => {
      const snack = await tx.snack.create({
        data: {
          cinemaId: dto.cinemaId,
          name: dto.name,
          description: dto.description ?? '',
          emoji: dto.emoji || '🍿',
          price: dto.price,
          dailyStock: dto.dailyStock ?? null,
          active: dto.active ?? true,
        },
      });
      await this.audit.log(actor, { action: 'snack.create', entity: 'Snack', entityId: snack.id, after: snack, cinemaId: snack.cinemaId }, tx);
      return snack;
    });
  }

  async update(id: string, dto: UpdateSnackDto, actor: Principal) {
    const before = await this.find(id, actor);
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.snack.update({
        where: { id },
        data: {
          name: dto.name,
          description: dto.description,
          emoji: dto.emoji === '' ? '🍿' : dto.emoji,
          price: dto.price,
          dailyStock: dto.dailyStock,
          active: dto.active,
        },
      });
      await this.audit.log(actor, { action: 'snack.update', entity: 'Snack', entityId: id, before, after, cinemaId: before.cinemaId }, tx);
      return after;
    });
  }

  /** Produtos já vendidos ficam no histórico: são desactivados em vez de apagados. */
  async remove(id: string, actor: Principal) {
    const before = await this.find(id, actor);
    const sold = await this.prisma.orderSnack.count({ where: { snackId: id } });
    return this.prisma.$transaction(async (tx) => {
      if (sold) {
        await tx.snack.update({ where: { id }, data: { active: false } });
      } else {
        await tx.snackUsage.deleteMany({ where: { snackId: id } });
        await tx.snack.delete({ where: { id } });
      }
      await this.audit.log(
        actor,
        { action: sold ? 'snack.deactivate' : 'snack.delete', entity: 'Snack', entityId: id, before, after: sold ? { active: false } : undefined, cinemaId: before.cinemaId },
        tx,
      );
      return { deleted: !sold, deactivated: !!sold };
    });
  }

  private async find(id: string, user: Principal) {
    const snack = await this.prisma.snack.findUnique({ where: { id } });
    if (!snack) throw notFound('Produto');
    ownCinemaOr404(user, snack.cinemaId, 'Produto');
    return snack;
  }
}

@ApiTags('Backoffice: bar e snacks')
@Controller('admin/snacks')
export class AdminSnacksController {
  constructor(private readonly snacks: AdminSnacksService) {}

  @Get()
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  list(@Query() q: SnacksQuery, @CurrentUser() user: Principal) {
    return this.snacks.list(q, user);
  }

  @Post()
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  create(@Body() dto: SnackDto, @CurrentUser() user: Principal) {
    return this.snacks.create(dto, user);
  }

  @Patch(':id')
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  update(@Param('id') id: string, @Body() dto: UpdateSnackDto, @CurrentUser() user: Principal) {
    return this.snacks.update(id, dto, user);
  }

  @Delete(':id')
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  remove(@Param('id') id: string, @CurrentUser() user: Principal) {
    return this.snacks.remove(id, user);
  }
}
