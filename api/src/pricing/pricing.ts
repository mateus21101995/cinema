import type { Format, Promotion, SeatKind, TicketType } from '@prisma/client';

export interface PriceRuleLike {
  format: Format;
  ticketType: TicketType;
  weekday: number | null;
  amount: number;
}

export type PriceTable = Partial<Record<TicketType, number>>;

/**
 * Preço de um lugar VIP numa sala normal (configurável no backoffice):
 * - VIP_TABLE: paga a tabela do formato VIP do cinema;
 * - SURCHARGE: paga a tabela da sessão mais um suplemento fixo.
 * Numa sessão VIP todos os lugares já usam a tabela VIP.
 */
export type VipSeatPolicy = { mode: 'VIP_TABLE' | 'SURCHARGE'; surcharge: number };

export function seatPrices(rules: PriceRuleLike[], session: Format, seat: SeatKind, weekday: number, vip: VipSeatPolicy): PriceTable {
  if (seat !== 'VIP' || session === 'VIP') return priceTable(rules, session, weekday);
  if (vip.mode === 'VIP_TABLE') return priceTable(rules, 'VIP', weekday);
  const base = priceTable(rules, session, weekday);
  return Object.fromEntries(Object.entries(base).map(([type, amount]) => [type, amount + vip.surcharge])) as PriceTable;
}

/** RN-20: a regra do próprio dia da semana ganha à regra geral. */
export function priceTable(rules: PriceRuleLike[], format: Format, weekday: number): PriceTable {
  const table: PriceTable = {};
  const applicable = rules.filter((r) => r.format === format);
  for (const r of applicable) if (r.weekday === null) table[r.ticketType] = r.amount;
  for (const r of applicable) if (r.weekday === weekday) table[r.ticketType] = r.amount;
  return table;
}

/** RN-22: filmes M/16 e M/18 não têm bilhete de Criança. */
export const childAllowed = (ageRating: number) => ageRating < 16;

/** RN-25: o desconto nunca deixa o total abaixo da taxa de serviço. */
export function discountFor(promo: Pick<Promotion, 'kind' | 'value'>, subtotal: number): number {
  const raw = promo.kind === 'PERCENT' ? Math.floor((subtotal * promo.value) / 100) : promo.value;
  return Math.max(0, Math.min(raw, subtotal));
}
