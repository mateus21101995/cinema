import { Injectable } from '@nestjs/common';
import { PrismaService } from './prisma.service.js';

import { DEFAULT_PRIVACY, DEFAULT_TERMS } from './legal-defaults.js';

/** Valores por omissão das regras configuráveis: [valor, variável de ambiente]. */
const DEFAULTS = {
  'hold.minutes': [10, 'HOLD_MINUTES'], // RN-10
  'hold.expressExtensionMinutes': [3], // RN-16
  'hold.referenceMinutes': [30], // RN-16
  'hold.referenceCloseBeforeMinutes': [30], // RN-16
  'order.maxSeats': [10, 'MAX_SEATS_PER_ORDER'], // RN-12
  'order.serviceFee': [200, 'SERVICE_FEE_KZ'], // RN-23
  'sales.closeAfterStartMinutes': [15, 'ONLINE_SALES_CLOSE_AFTER_START_MIN'], // RN-03
  'session.almostFullPercent': [85], // RN-06
  'seats.accessibleReleaseMinutes': [30], // RN-18
  'snacks.closeBeforeMinutes': [30], // RN-60
  'reservation.closeBeforeMinutes': [30], // cap. 10.5
  'payments.expressTimeoutSeconds': [90], // RN-34
  'payments.maxFailures': [3], // RN-35
  'payments.express.enabled': [true, 'PAYMENT_EXPRESS_ENABLED'],
  'payments.reference.enabled': [false, 'PAYMENT_REFERENCE_ENABLED'],
  'pricing.vipSeatMode': ['VIP_TABLE'], // VIP_TABLE | SURCHARGE (lugares VIP em salas normais)
  'pricing.vipSeatSurchargeKz': [1500],
  'refunds.approvalAboveKz': [50_000], // RN-46
  'exchange.untilMinutesBefore': [120], // RN-40
  'cancel.untilMinutesBefore': [1440], // RN-42
  'cancel.destination': ['ACCOUNT_CREDIT'], // RN-42: ACCOUNT_CREDIT | ORIGINAL_METHOD
  'points.perKz': [100], // RN-70: 1 ponto por cada 100 Kz
  'points.redeemBlock': [100], // RN-71: 100 pontos...
  'points.redeemValueKz': [1000], // ...= 1.000 Kz
  'points.validityMonths': [12],
  'reminder.hoursBefore': [3], // cap. 3.6
  // Textos legais mostrados no checkout. Valores provisórios: têm de ser revistos pelo jurídico do ZAP.
  'legal.termsVersion': ['2026-12-provisorio'],
  'legal.terms': [DEFAULT_TERMS],
  'legal.privacy': [DEFAULT_PRIVACY],
} satisfies Record<string, [number | boolean | string, string?]>;

export type SettingKey = keyof typeof DEFAULTS;
type Value<K extends SettingKey> = (typeof DEFAULTS)[K][0] extends boolean
  ? boolean
  : (typeof DEFAULTS)[K][0] extends string
    ? string
    : number;

/** Lista para o backoffice: chave, valor actual e tipo. */
export const SETTING_KEYS = () => Object.keys(DEFAULTS) as SettingKey[];

const CACHE_MS = 5_000;

/** Prioridade: tabela Setting > .env > valor por omissão (cap. 13). */
@Injectable()
export class SettingsService {
  private cache = new Map<string, unknown>();
  private loadedAt = 0;

  constructor(private readonly prisma: PrismaService) {}

  async get<K extends SettingKey>(key: K): Promise<Value<K>> {
    if (Date.now() - this.loadedAt > CACHE_MS) {
      const rows = await this.prisma.setting.findMany();
      this.cache = new Map(rows.map((r) => [r.key, r.value]));
      this.loadedAt = Date.now();
    }
    const [fallback, envName] = DEFAULTS[key] as [number | boolean | string, string?];
    const stored = this.cache.get(key);
    if (typeof stored === typeof fallback) return stored as Value<K>;

    const env = envName ? process.env[envName] : undefined;
    if (env === undefined || env === '') return fallback as Value<K>;
    if (typeof fallback === 'boolean') return (env === 'true') as Value<K>;
    if (typeof fallback === 'string') return env as Value<K>;
    const number = Number(env);
    if (!Number.isFinite(number)) throw new Error(`${envName} tem de ser um número.`);
    return number as Value<K>;
  }

  /** Esquece a cache (usado depois de alterar uma configuração). */
  async all() {
    return Object.fromEntries(await Promise.all(SETTING_KEYS().map(async (k) => [k, await this.get(k)] as const)));
  }

  defaultOf(key: SettingKey) {
    return DEFAULTS[key][0];
  }

  /** Variável de ambiente que define a chave (para o backoffice mostrar de onde vem o valor). */
  envOf(key: SettingKey): string | undefined {
    return (DEFAULTS[key] as [unknown, string?])[1];
  }

  invalidate() {
    this.loadedAt = 0;
  }
}
