import { Body, Controller, Delete, Get, Injectable, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiTags, PartialType } from '@nestjs/swagger';
import { Format, PromotionKind } from '@prisma/client';
import type { Prisma, Promotion } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { AuditService } from '../../audit/audit.service.js';
import { Auth, CurrentUser, forbidden } from '../../auth/auth.guard.js';
import type { Principal } from '../../auth/principal.js';
import { notFound } from '../../common/errors.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { BACKOFFICE, conflict, invalid, PageQuery, page, paging, PROGRAMMING } from './common.js';
import { toDate } from './movies.js';

const DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/;

export class PromotionDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @Matches(/^[A-Z0-9_-]{3,40}$/, { message: 'code: 3 a 40 letras, números, - ou _' })
  code: string;

  @IsEnum(PromotionKind)
  kind: PromotionKind;

  /** Percentagem (1-100) ou valor em Kz. */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  value: number;

  /** RN-24: limite total; null = sem limite. */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  maxUses?: number | null;

  /** RN-24: limite por cliente (email ou telemóvel); null = sem limite. */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  maxPerUser?: number | null;

  /** RN-24: valor mínimo dos bilhetes e snacks. */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Type(() => Number)
  @IsInt()
  @Min(0)
  minTotal?: number | null;

  @Matches(DATE)
  validFrom: string;

  @Matches(DATE)
  validTo: string;

  /** Listas vazias = todos. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  movieIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  cinemaIds?: string[];

  @IsOptional()
  @IsArray()
  @IsEnum(Format, { each: true })
  formats?: Format[];
}

export class UpdatePromotionDto extends PartialType(PromotionDto) {}

export class PromotionsQuery extends PageQuery {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  q?: string;

  @IsOptional()
  @IsIn(['active', 'scheduled', 'ended'])
  state?: 'active' | 'scheduled' | 'ended';
}

/**
 * Códigos promocionais (RN-24, RN-25). O gestor só cria e altera promoções do seu cinema;
 * vê também as promoções gerais (de todos os cinemas), mas não as altera.
 */
@Injectable()
export class AdminPromotionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(q: PromotionsQuery, user: Principal) {
    const p = paging(q);
    const now = new Date();
    const where: Prisma.PromotionWhereInput = {
      ...(q.q && { code: { contains: q.q.toUpperCase() } }),
      ...(q.state === 'active' && { validFrom: { lte: now }, validTo: { gt: now } }),
      ...(q.state === 'scheduled' && { validFrom: { gt: now } }),
      ...(q.state === 'ended' && { validTo: { lte: now } }),
      ...(user.role !== 'ADMIN' && { OR: [{ cinemaIds: { has: user.cinemaId ?? '-' } }, { cinemaIds: { isEmpty: true } }] }),
    };
    const [items, total] = await Promise.all([
      this.prisma.promotion.findMany({ where, orderBy: [{ validTo: 'desc' }, { code: 'asc' }], skip: p.skip, take: p.take }),
      this.prisma.promotion.count({ where }),
    ]);
    return page(
      items.map((promo) => ({
        ...promo,
        state: promo.validFrom > now ? 'scheduled' : promo.validTo <= now ? 'ended' : 'active',
        editable: this.canEdit(user, promo),
      })),
      total,
      p,
    );
  }

  async create(dto: PromotionDto, actor: Principal) {
    const data = await this.data(dto, actor, null);
    if (await this.prisma.promotion.findUnique({ where: { code: dto.code } })) {
      throw conflict('PROMO_CODE_TAKEN', `Já existe o código ${dto.code}.`);
    }
    return this.prisma.$transaction(async (tx) => {
      const promo = await tx.promotion.create({ data: data as Prisma.PromotionCreateInput });
      await this.audit.log(actor, { action: 'promotion.create', entity: 'Promotion', entityId: promo.id, after: promo, cinemaId: scopeOf(promo) }, tx);
      return promo;
    });
  }

  async update(id: string, dto: UpdatePromotionDto, actor: Principal) {
    const before = await this.find(id, actor);
    if (dto.code && dto.code !== before.code) {
      if (before.usedCount) throw conflict('PROMO_IN_USE', 'Este código já foi usado e não pode mudar de nome. Cria um novo.');
      if (await this.prisma.promotion.findUnique({ where: { code: dto.code } })) throw conflict('PROMO_CODE_TAKEN', `Já existe o código ${dto.code}.`);
    }
    const data = await this.data(dto, actor, before);
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.promotion.update({ where: { id }, data });
      await this.audit.log(actor, { action: 'promotion.update', entity: 'Promotion', entityId: id, before, after, cinemaId: scopeOf(after) }, tx);
      return after;
    });
  }

  /** Uma promoção já usada não se apaga (os pedidos apontam para ela): termina agora. */
  async remove(id: string, actor: Principal) {
    const before = await this.find(id, actor);
    const orders = await this.prisma.order.count({ where: { promotionId: id } });
    return this.prisma.$transaction(async (tx) => {
      if (orders) await tx.promotion.update({ where: { id }, data: { validTo: new Date() } });
      else await tx.promotion.delete({ where: { id } });
      await this.audit.log(
        actor,
        { action: orders ? 'promotion.end' : 'promotion.delete', entity: 'Promotion', entityId: id, before, after: orders ? { validTo: new Date() } : undefined, cinemaId: scopeOf(before) },
        tx,
      );
      return { deleted: !orders, ended: !!orders };
    });
  }

  private canEdit(user: Principal, promo: Pick<Promotion, 'cinemaIds'>) {
    return user.role === 'ADMIN' || (promo.cinemaIds.length === 1 && promo.cinemaIds[0] === user.cinemaId);
  }

  private async find(id: string, user: Principal) {
    const promo = await this.prisma.promotion.findUnique({ where: { id } });
    if (!promo) throw notFound('Promoção');
    if (!this.canEdit(user, promo)) {
      if (user.role !== 'ADMIN' && !promo.cinemaIds.includes(user.cinemaId ?? '-') && promo.cinemaIds.length) throw notFound('Promoção');
      throw forbidden('Esta promoção abrange outros cinemas: só o administrador a pode alterar.');
    }
    return promo;
  }

  private async data(dto: UpdatePromotionDto, actor: Principal, before: Promotion | null) {
    const data: Prisma.PromotionUpdateInput = {};
    if (dto.code !== undefined) data.code = dto.code;
    if (dto.kind !== undefined) data.kind = dto.kind;
    if (dto.value !== undefined) data.value = dto.value;
    if (dto.maxUses !== undefined) data.maxUses = dto.maxUses;
    if (dto.maxPerUser !== undefined) data.maxPerUser = dto.maxPerUser;
    if (dto.minTotal !== undefined) data.minTotal = dto.minTotal || null;
    if (dto.validFrom !== undefined) data.validFrom = toDate(dto.validFrom);
    if (dto.validTo !== undefined) data.validTo = toDate(dto.validTo);
    if (dto.formats !== undefined) data.formats = [...new Set(dto.formats)];
    if (dto.movieIds !== undefined) {
      const ids = [...new Set(dto.movieIds)];
      const found = await this.prisma.movie.count({ where: { id: { in: ids } } });
      if (found !== ids.length) throw notFound('Filme');
      data.movieIds = ids;
    }

    // O gestor só cria promoções para o seu cinema.
    if (actor.role !== 'ADMIN') {
      if (!actor.cinemaId) throw forbidden('Esta conta não está associada a um cinema.');
      if (dto.cinemaIds && (dto.cinemaIds.length !== 1 || dto.cinemaIds[0] !== actor.cinemaId)) {
        throw forbidden('Só podes criar promoções para o teu cinema.');
      }
      if (!before) data.cinemaIds = [actor.cinemaId];
    } else if (dto.cinemaIds !== undefined) {
      const ids = [...new Set(dto.cinemaIds)];
      const found = await this.prisma.cinema.count({ where: { id: { in: ids } } });
      if (found !== ids.length) throw notFound('Cinema');
      data.cinemaIds = ids;
    }
    if (!before) {
      data.movieIds ??= [];
      data.formats ??= [];
      data.cinemaIds ??= [];
      if (dto.maxPerUser === undefined) data.maxPerUser = 1;
    }

    const kind = (data.kind as PromotionKind | undefined) ?? before?.kind;
    const value = (data.value as number | undefined) ?? before?.value ?? 0;
    if (kind === 'PERCENT' && value > 100) throw invalid('PROMO_PERCENT', 'A percentagem tem de estar entre 1 e 100.');
    const from = (data.validFrom as Date | undefined) ?? before?.validFrom;
    const to = (data.validTo as Date | undefined) ?? before?.validTo;
    if (!from || !to || Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) {
      throw invalid('INVALID_DATES', 'O fim da validade tem de ser depois do início.');
    }
    const maxUses = data.maxUses === undefined ? before?.maxUses : (data.maxUses as number | null);
    if (before && maxUses !== null && maxUses !== undefined && maxUses < before.usedCount) {
      throw invalid('PROMO_LIMIT_BELOW_USES', `Este código já foi usado ${before.usedCount} vezes; o limite não pode ser menor.`);
    }
    return data;
  }
}

/** Cinema para a auditoria: só quando a promoção é de um único cinema. */
const scopeOf = (p: Pick<Promotion, 'cinemaIds'>) => (p.cinemaIds.length === 1 ? p.cinemaIds[0] : null);

@ApiTags('Backoffice: promoções')
@Controller('admin/promotions')
export class AdminPromotionsController {
  constructor(private readonly promotions: AdminPromotionsService) {}

  @Get()
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  list(@Query() q: PromotionsQuery, @CurrentUser() user: Principal) {
    return this.promotions.list(q, user);
  }

  @Post()
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  create(@Body() dto: PromotionDto, @CurrentUser() user: Principal) {
    return this.promotions.create(dto, user);
  }

  @Patch(':id')
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  update(@Param('id') id: string, @Body() dto: UpdatePromotionDto, @CurrentUser() user: Principal) {
    return this.promotions.update(id, dto, user);
  }

  @Delete(':id')
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  remove(@Param('id') id: string, @CurrentUser() user: Principal) {
    return this.promotions.remove(id, user);
  }
}
