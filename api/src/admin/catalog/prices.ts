import { Body, Controller, Delete, Get, Injectable, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Format, TicketType } from '@prisma/client';
import type { PriceRule } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsInt, IsOptional, IsString, Matches, Max, Min, ValidateIf } from 'class-validator';
import { AuditService } from '../../audit/audit.service.js';
import { Auth, cinemaScope, CurrentUser } from '../../auth/auth.guard.js';
import type { Principal } from '../../auth/principal.js';
import { notFound } from '../../common/errors.js';
import { fromLuanda, luandaDay, luandaWeekday, MINUTE_MS } from '../../common/luanda.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { SettingsService } from '../../infra/settings.service.js';
import { priceTable, seatPrices } from '../../pricing/pricing.js';
import { PricingService } from '../../pricing/pricing.service.js';
import { BACKOFFICE, conflict, invalid, ownCinemaOr404, PROGRAMMING, ToBool } from './common.js';
import { parseLocal } from './session-rules.js';

const DATE_TIME = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/;
const FORMATS: Format[] = ['F2D', 'F3D', 'VIP'];

export class PriceRuleDto {
  @IsString()
  cinemaId: string;

  @IsEnum(Format)
  format: Format;

  @IsEnum(TicketType)
  ticketType: TicketType;

  /** 0 (domingo) a 6; null = todos os dias. */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(6)
  weekday?: number | null;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  amount: number;

  /** A partir de quando vale (Luanda). Omisso = já. */
  @IsOptional()
  @Matches(DATE_TIME)
  validFrom?: string;
}

export class PricesQuery {
  @IsOptional()
  @IsString()
  cinemaId?: string;

  @IsOptional()
  @IsEnum(Format)
  format?: Format;

  /** Incluir regras antigas (já substituídas). */
  @IsOptional()
  @ToBool()
  @IsBoolean()
  history?: boolean;
}

export class PreviewQuery {
  @IsString()
  cinemaId: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date: string;
}

type RuleState = 'CURRENT' | 'SCHEDULED' | 'ENDED';
const stateOf = (r: PriceRule, now = new Date()): RuleState =>
  r.validFrom > now ? 'SCHEDULED' : r.validTo && r.validTo <= now ? 'ENDED' : 'CURRENT';

/**
 * Tabela de preços (RN-20). As regras nunca são editadas: uma alteração cria uma regra nova
 * a partir de uma data e fecha a anterior nessa data, por isso o histórico fica intacto e os
 * pedidos já criados mantêm o preço com que foram feitos (RN-26).
 */
@Injectable()
export class AdminPricesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly pricing: PricingService,
    private readonly settings: SettingsService,
  ) {}

  async list(q: PricesQuery, user: Principal) {
    const scope = cinemaScope(user, q.cinemaId);
    const now = new Date();
    const rules = await this.prisma.priceRule.findMany({
      where: {
        cinemaId: scope ?? undefined,
        format: q.format,
        ...(q.history ? {} : { OR: [{ validTo: null }, { validTo: { gt: now } }] }),
      },
      orderBy: [{ cinemaId: 'asc' }, { format: 'asc' }, { ticketType: 'asc' }, { weekday: 'asc' }, { validFrom: 'asc' }],
      include: { cinema: { select: { name: true } } },
    });
    return {
      items: rules.map(({ cinema, ...r }) => ({ ...r, cinemaName: cinema.name, state: stateOf(r, now) })),
      serviceFee: await this.settings.get('order.serviceFee'),
    };
  }

  async create(dto: PriceRuleDto, actor: Principal) {
    cinemaScope(actor, dto.cinemaId);
    if (!(await this.prisma.cinema.findUnique({ where: { id: dto.cinemaId } }))) throw notFound('Cinema');
    const now = new Date();
    const validFrom = dto.validFrom ? parseLocal(dto.validFrom.length === 10 ? `${dto.validFrom}T00:00` : dto.validFrom) : now;
    if (Number.isNaN(validFrom.getTime())) throw invalid('INVALID_DATE', 'Data inválida.');
    // Uma alteração não pode mudar o passado (RN-26); 1 minuto de tolerância para o relógio do navegador.
    if (validFrom.getTime() < now.getTime() - MINUTE_MS) {
      throw invalid('PRICE_IN_PAST', 'A data de início tem de ser hoje (agora) ou no futuro.');
    }
    const weekday = dto.weekday ?? null;
    const key = { cinemaId: dto.cinemaId, format: dto.format, ticketType: dto.ticketType, weekday };

    return this.prisma.$transaction(async (tx) => {
      // Regras da mesma linha que ainda valem depois de validFrom.
      const open = await tx.priceRule.findMany({ where: { ...key, OR: [{ validTo: null }, { validTo: { gt: validFrom } }] } });
      const closed: PriceRule[] = [];
      const replaced: PriceRule[] = [];
      for (const r of open) {
        if (r.validFrom < validFrom) {
          closed.push(await tx.priceRule.update({ where: { id: r.id }, data: { validTo: validFrom } }));
        } else {
          // Ainda não estava em vigor: a nova substitui-a.
          await tx.priceRule.delete({ where: { id: r.id } });
          replaced.push(r);
        }
      }
      const rule = await tx.priceRule.create({ data: { ...key, amount: dto.amount, validFrom } });
      await this.audit.log(
        actor,
        {
          action: 'price.create',
          entity: 'PriceRule',
          entityId: rule.id,
          before: open.length ? { rules: open.map((r) => ({ id: r.id, amount: r.amount, validFrom: r.validFrom, validTo: r.validTo })) } : undefined,
          after: { ...rule, closed: closed.map((r) => r.id), replaced: replaced.map((r) => r.id) },
          cinemaId: dto.cinemaId,
        },
        tx,
      );
      return { rule, closed: closed.length, replaced: replaced.length };
    });
  }

  /**
   * Retira uma regra: se ainda não está em vigor, apaga-a (e a anterior volta a valer);
   * se está em vigor, termina-a agora. Regras antigas ficam como histórico.
   */
  async remove(id: string, actor: Principal) {
    const rule = await this.prisma.priceRule.findUnique({ where: { id } });
    if (!rule) throw notFound('Preço');
    ownCinemaOr404(actor, rule.cinemaId, 'Preço');
    const state = stateOf(rule);
    if (state === 'ENDED') throw conflict('PRICE_ENDED', 'Este preço já terminou e fica no histórico.');
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      if (state === 'SCHEDULED') {
        await tx.priceRule.delete({ where: { id } });
        await tx.priceRule.updateMany({
          where: { cinemaId: rule.cinemaId, format: rule.format, ticketType: rule.ticketType, weekday: rule.weekday, validTo: rule.validFrom },
          data: { validTo: rule.validTo },
        });
      } else {
        await tx.priceRule.update({ where: { id }, data: { validTo: now } });
      }
      await this.audit.log(
        actor,
        { action: state === 'SCHEDULED' ? 'price.delete' : 'price.end', entity: 'PriceRule', entityId: id, before: rule, after: state === 'SCHEDULED' ? undefined : { validTo: now }, cinemaId: rule.cinemaId },
        tx,
      );
      return { removed: state === 'SCHEDULED', ended: state === 'CURRENT' };
    });
  }

  /** Preços de um dia (como o site os vai mostrar): tabela por formato e lugares VIP em salas normais. */
  async preview(q: PreviewQuery, user: Principal) {
    cinemaScope(user, q.cinemaId);
    const at = fromLuanda(q.date, '12:00');
    const today = luandaDay(new Date()) === q.date;
    const rules = await this.pricing.rules(q.cinemaId, today ? new Date() : at);
    const weekday = luandaWeekday(at);
    const vip = await this.pricing.vipPolicy();
    const formats = Object.fromEntries(FORMATS.map((f) => [f, priceTable(rules, f, weekday)]));
    const vipSeat = Object.fromEntries(
      (['F2D', 'F3D'] as const).map((f) => [f, seatPrices(rules, f, 'VIP', weekday, vip)]),
    );
    return { date: q.date, weekday, formats, vipSeat, vipPolicy: vip, serviceFee: await this.settings.get('order.serviceFee') };
  }
}

@ApiTags('Backoffice: preços')
@Controller('admin/prices')
export class AdminPricesController {
  constructor(private readonly prices: AdminPricesService) {}

  @Get()
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  list(@Query() q: PricesQuery, @CurrentUser() user: Principal) {
    return this.prices.list(q, user);
  }

  @Get('preview')
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  preview(@Query() q: PreviewQuery, @CurrentUser() user: Principal) {
    return this.prices.preview(q, user);
  }

  @Post()
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  create(@Body() dto: PriceRuleDto, @CurrentUser() user: Principal) {
    return this.prices.create(dto, user);
  }

  @Delete(':id')
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  remove(@Param('id') id: string, @CurrentUser() user: Principal) {
    return this.prices.remove(id, user);
  }
}

