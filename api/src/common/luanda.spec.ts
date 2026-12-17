import { fromLuanda, luandaDay, luandaDayRange, luandaWeekday } from './luanda.js';

describe('datas de Luanda', () => {
  it('usa o dia local e não o dia UTC', () => {
    const lateNight = new Date('2026-12-21T23:30:00Z'); // 00:30 de terça em Luanda
    expect(luandaDay(lateNight)).toBe('2026-12-22');
    expect(luandaWeekday(lateNight)).toBe(2);
  });

  it('converte hora local e limites do dia para UTC', () => {
    expect(fromLuanda('2026-12-16', '19:00').toISOString()).toBe('2026-12-16T18:00:00.000Z');
    const { gte, lt } = luandaDayRange('2026-12-16');
    expect(gte.toISOString()).toBe('2026-12-15T23:00:00.000Z');
    expect(lt.toISOString()).toBe('2026-12-16T23:00:00.000Z');
  });
});
