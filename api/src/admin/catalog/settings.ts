import { Body, Controller, Delete, Get, Injectable, Param, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Prisma } from '@prisma/client';
import { IsObject } from 'class-validator';
import { AuditService } from '../../audit/audit.service.js';
import { Auth, CurrentUser } from '../../auth/auth.guard.js';
import type { Principal } from '../../auth/principal.js';
import { notFound } from '../../common/errors.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { SETTING_KEYS, type SettingKey, SettingsService } from '../../infra/settings.service.js';
import { ADMIN_ONLY, BACKOFFICE, invalid } from './common.js';

/** Valores aceites para as chaves de texto com opções fixas. */
export const SETTING_OPTIONS: Partial<Record<SettingKey, string[]>> = {
  'pricing.vipSeatMode': ['VIP_TABLE', 'SURCHARGE'],
  'cancel.destination': ['ACCOUNT_CREDIT', 'ORIGINAL_METHOD'],
};

/** Limites dos números (por omissão: inteiro de 0 a 10 milhões). */
const RANGES: Partial<Record<SettingKey, [number, number]>> = {
  'hold.minutes': [1, 60],
  'hold.expressExtensionMinutes': [0, 30],
  'order.maxSeats': [1, 50],
  'session.almostFullPercent': [1, 100],
  'payments.expressTimeoutSeconds': [30, 600],
  'payments.maxFailures': [1, 20],
  'points.perKz': [1, 1_000_000],
  'points.redeemBlock': [1, 1_000_000],
  'points.validityMonths': [1, 120],
  'reminder.hoursBefore': [1, 72],
};
const MAX_TEXT = 100_000;

export class SaveSettingsDto {
  /** { chave: valor }. O tipo de cada valor tem de ser o do valor por omissão. */
  @IsObject()
  values: Record<string, unknown>;
}

/** Valida um valor contra o tipo e os limites da chave. Devolve a mensagem de erro, ou null. */
export function checkSetting(key: string, value: unknown, fallback: unknown): string | null {
  if (typeof value !== typeof fallback) {
    const type = typeof fallback === 'boolean' ? 'sim/não' : typeof fallback === 'number' ? 'um número' : 'texto';
    return `"${key}" tem de ser ${type}.`;
  }
  if (typeof value === 'number') {
    const [min, max] = RANGES[key as SettingKey] ?? [0, 10_000_000];
    if (!Number.isInteger(value) || value < min || value > max) return `"${key}" tem de ser um número inteiro entre ${min} e ${max}.`;
  }
  if (typeof value === 'string') {
    const options = SETTING_OPTIONS[key as SettingKey];
    if (options && !options.includes(value)) return `"${key}" tem de ser um de: ${options.join(', ')}.`;
    if (!value.trim()) return `"${key}" não pode ficar vazio.`;
    if (value.length > MAX_TEXT) return `"${key}" é demasiado longo.`;
  }
  return null;
}

/** Configurações (cap. 3.5, cap. 13): a tabela Setting tem prioridade sobre o .env. Só o administrador. */
@Injectable()
export class AdminSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  async list() {
    this.settings.invalidate();
    const [values, rows] = await Promise.all([this.settings.all(), this.prisma.setting.findMany()]);
    const stored = new Map(rows.map((r) => [r.key, r.value]));
    return {
      items: SETTING_KEYS().map((key) => {
        const fallback = this.settings.defaultOf(key);
        const env = this.settings.envOf(key);
        const fromDb = typeof stored.get(key) === typeof fallback;
        return {
          key,
          value: values[key],
          default: fallback,
          type: typeof fallback as 'number' | 'boolean' | 'string',
          options: SETTING_OPTIONS[key] ?? null,
          range: typeof fallback === 'number' ? (RANGES[key] ?? [0, 10_000_000]) : null,
          env: env ?? null,
          source: fromDb ? 'database' : env && process.env[env] ? 'env' : 'default',
        };
      }),
    };
  }

  async save(dto: SaveSettingsDto, actor: Principal) {
    const known = new Set<string>(SETTING_KEYS());
    const entries = Object.entries(dto.values);
    if (!entries.length) throw invalid('NOTHING_TO_SAVE', 'Não há alterações para gravar.');
    const errors: Record<string, string> = {};
    for (const [key, value] of entries) {
      if (!known.has(key)) {
        errors[key] = `"${key}" não é uma configuração conhecida.`;
        continue;
      }
      const problem = checkSetting(key, value, this.settings.defaultOf(key as SettingKey));
      if (problem) errors[key] = problem;
    }
    if (Object.keys(errors).length) throw invalid('INVALID_SETTING', Object.values(errors)[0], { errors });

    const current = await this.settings.all();
    const changed = entries.filter(([key, value]) => current[key] !== value);
    await this.prisma.$transaction(async (tx) => {
      for (const [key, value] of entries) {
        const json = value as Prisma.InputJsonValue;
        await tx.setting.upsert({ where: { key }, create: { key, value: json }, update: { value: json } });
      }
      for (const [key, value] of changed) {
        await this.audit.log(actor, { action: 'setting.update', entity: 'Setting', entityId: key, before: { value: current[key] }, after: { value }, cinemaId: null }, tx);
      }
    });
    this.settings.invalidate();
    return this.list();
  }

  /** Volta ao valor do .env ou ao valor por omissão. */
  async reset(key: string, actor: Principal) {
    if (!(SETTING_KEYS() as string[]).includes(key)) throw notFound('Configuração');
    const before = await this.settings.get(key as SettingKey);
    await this.prisma.$transaction(async (tx) => {
      await tx.setting.deleteMany({ where: { key } });
      await this.audit.log(actor, { action: 'setting.reset', entity: 'Setting', entityId: key, before: { value: before }, cinemaId: null }, tx);
    });
    this.settings.invalidate();
    return this.list();
  }
}

@ApiTags('Backoffice: configurações')
@Controller('admin/settings')
export class AdminSettingsController {
  constructor(private readonly service: AdminSettingsService) {}

  @Get()
  @Auth({ audience: BACKOFFICE, roles: ADMIN_ONLY })
  list() {
    return this.service.list();
  }

  @Put()
  @Auth({ audience: BACKOFFICE, roles: ADMIN_ONLY })
  save(@Body() dto: SaveSettingsDto, @CurrentUser() user: Principal) {
    return this.service.save(dto, user);
  }

  @Delete(':key')
  @Auth({ audience: BACKOFFICE, roles: ADMIN_ONLY })
  reset(@Param('key') key: string, @CurrentUser() user: Principal) {
    return this.service.reset(key, user);
  }
}
