import { DAY_MS, fromLuanda, luandaDay, luandaWeekday } from '../../common/luanda.js';

/** Funções puras das sessões (RN-02 e séries), testadas em session-rules.spec.ts. */

export interface Interval {
  startsAt: Date;
  /** Inclui os 20 minutos de limpeza (RN-02). */
  endsAt: Date;
}

/** RN-02: duas sessões na mesma sala sobrepõem-se se os intervalos (com limpeza) se cruzam. */
export const overlaps = (a: Interval, b: Interval) => a.startsAt < b.endsAt && b.startsAt < a.endsAt;

export const MAX_SERIES = 200;

/** "AAAA-MM-DDTHH:mm" sem fuso é hora de Luanda; com fuso (ou Z), fica como está. */
export function parseLocal(value: string): Date {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(value);
  return m ? fromLuanda(m[1], m[2]) : new Date(value);
}

/**
 * Início de cada sessão de uma série: todos os dias (ou só os dias da semana indicados,
 * 0 = domingo) entre `from` e `to` (inclusive, dias de Luanda), a cada uma das horas.
 */
export function seriesStarts(input: { from: string; to: string; times: string[]; weekdays?: number[] }): Date[] {
  const first = fromLuanda(input.from);
  const last = fromLuanda(input.to);
  const starts: Date[] = [];
  const times = [...new Set(input.times)].sort();
  for (let t = first.getTime(); t <= last.getTime(); t += DAY_MS) {
    const day = luandaDay(new Date(t));
    if (input.weekdays?.length && !input.weekdays.includes(luandaWeekday(new Date(t)))) continue;
    for (const time of times) {
      starts.push(fromLuanda(day, time));
      if (starts.length > MAX_SERIES) return starts;
    }
  }
  return starts;
}

/** Pares da própria série que se sobrepõem (ex.: 19:00 e 20:00 para um filme de 2 horas). */
export function internalConflicts(items: Interval[]): [number, number][] {
  const sorted = items.map((it, i) => ({ it, i })).sort((a, b) => a.it.startsAt.getTime() - b.it.startsAt.getTime());
  const pairs: [number, number][] = [];
  for (let k = 1; k < sorted.length; k++) {
    if (overlaps(sorted[k - 1].it, sorted[k].it)) pairs.push([sorted[k - 1].i, sorted[k].i]);
  }
  return pairs;
}
