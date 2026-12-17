import { fromLuanda, MINUTE_MS } from '../../common/luanda.js';
import { checkSetting } from './settings.js';
import { diffLayout, generateGrid, type SeatInput, type SeatRow, validateLayout } from './layout.js';
import { internalConflicts, overlaps, parseLocal, seriesStarts } from './session-rules.js';
import { sessionEnd, slugify } from './common.js';

const at = (time: string, day = '2026-12-20') => fromLuanda(day, time);

describe('RN-02: sobreposição com 20 minutos de limpeza', () => {
  const a = { startsAt: at('19:00'), endsAt: sessionEnd(at('19:00'), 100) }; // termina 20:40, sala livre às 21:00

  it('sessão que começa antes do fim da limpeza choca', () => {
    expect(overlaps(a, { startsAt: at('20:59'), endsAt: at('23:00') })).toBe(true);
  });

  it('sessão que começa quando a limpeza acaba não choca', () => {
    expect(overlaps(a, { startsAt: at('21:00'), endsAt: at('23:00') })).toBe(false);
  });

  it('sessão antes, cuja limpeza acaba às 19:00, não choca', () => {
    expect(overlaps(a, { startsAt: at('17:00'), endsAt: at('19:00') })).toBe(false);
  });

  it('detecta conflitos dentro da própria série', () => {
    const slots = ['19:00', '20:00', '23:00'].map((t) => ({ startsAt: at(t), endsAt: sessionEnd(at(t), 100) }));
    expect(internalConflicts(slots)).toEqual([[0, 1]]);
  });
});

describe('séries de sessões', () => {
  it('todos os dias às 19:00 durante 2 semanas', () => {
    const starts = seriesStarts({ from: '2026-12-20', to: '2027-01-02', times: ['19:00'] });
    expect(starts).toHaveLength(14);
    expect(starts[0]).toEqual(new Date('2026-12-20T18:00:00Z')); // Luanda = UTC+1
    expect(starts[13]).toEqual(new Date('2027-01-02T18:00:00Z'));
  });

  it('só nos dias da semana escolhidos, com várias horas', () => {
    // 2026-12-20 é domingo
    const starts = seriesStarts({ from: '2026-12-20', to: '2026-12-26', times: ['21:30', '18:00'], weekdays: [2, 6] });
    expect(starts.map((d) => d.toISOString())).toEqual([
      '2026-12-22T17:00:00.000Z',
      '2026-12-22T20:30:00.000Z',
      '2026-12-26T17:00:00.000Z',
      '2026-12-26T20:30:00.000Z',
    ]);
  });

  it('hora sem fuso é hora de Luanda', () => {
    expect(parseLocal('2026-12-20T19:00')).toEqual(new Date('2026-12-20T18:00:00Z'));
    expect(parseLocal('2026-12-20T19:00:00Z')).toEqual(new Date('2026-12-20T19:00:00Z'));
  });

  it('sessionEnd inclui a limpeza', () => {
    expect(sessionEnd(at('19:00'), 100).getTime() - at('19:00').getTime()).toBe(120 * MINUTE_MS);
  });
});

describe('mapa de lugares', () => {
  const room: SeatRow[] = generateGrid(2, 4, [2]).map((s, i) => ({ ...s, id: `s${i}` }));

  it('gera corredores como saltos na grelha', () => {
    expect(room.filter((s) => s.row === 'A').map((s) => s.x)).toEqual([0, 1, 3, 4]);
  });

  it('recusa etiquetas e posições repetidas', () => {
    const problems = validateLayout([
      { row: 'A', number: 1, x: 0, y: 0, kind: 'STANDARD' },
      { row: 'A', number: 1, x: 0, y: 0, kind: 'VIP' },
    ]);
    expect(problems.map((p) => p.code)).toEqual(['DUPLICATE_LABEL', 'DUPLICATE_POSITION']);
  });

  it('não deixa mudar nem retirar lugares vendidos em sessões futuras', () => {
    const next = room.filter((s) => s.id !== 's0').map((s) => (s.id === 's1' ? { ...s, kind: 'BLOCKED' as const } : s));
    const diff = diffLayout(room, next, new Set(['s0', 's1']), new Set());
    expect(diff.problems.map((p) => [p.code, p.seat])).toEqual([
      ['SEAT_SOLD', 'A2'],
      ['SEAT_SOLD', 'A1'],
    ]);
  });

  it('lugares com histórico podem mudar mas não ser apagados', () => {
    const next = room.filter((s) => s.id !== 's7').map((s) => (s.id === 's6' ? { ...s, kind: 'BLOCKED' as const } : s));
    const diff = diffLayout(room, next, new Set(), new Set(['s6', 's7']));
    expect(diff.update.map((s) => s.id)).toEqual(['s6']);
    expect(diff.problems.map((p) => p.code)).toEqual(['SEAT_HAS_HISTORY']);
  });

  it('cria, altera e apaga', () => {
    const next: SeatInput[] = [...room.slice(1), { row: 'C', number: 1, x: 0, y: 2, kind: 'ACCESSIBLE' as const }];
    next[0] = { ...next[0], kind: 'VIP' };
    const diff = diffLayout(room, next, new Set(), new Set());
    expect(diff.problems).toEqual([]);
    expect([diff.create.length, diff.update.length, diff.remove.length]).toEqual([1, 1, 1]);
  });
});

describe('configurações', () => {
  it('valida o tipo pelo valor por omissão', () => {
    expect(checkSetting('payments.express.enabled', 'false', true)).toMatch(/sim\/não/);
    expect(checkSetting('payments.express.enabled', false, true)).toBeNull();
    expect(checkSetting('order.serviceFee', 150.5, 200)).toMatch(/inteiro/);
    expect(checkSetting('order.maxSeats', 0, 10)).toMatch(/entre 1 e 50/);
    expect(checkSetting('pricing.vipSeatMode', 'OUTRO', 'VIP_TABLE')).toMatch(/VIP_TABLE, SURCHARGE/);
    expect(checkSetting('pricing.vipSeatMode', 'SURCHARGE', 'VIP_TABLE')).toBeNull();
    expect(checkSetting('legal.terms', '  ', 'x')).toMatch(/vazio/);
  });
});

it('slugify', () => {
  expect(slugify('Ngola: A Lenda (2026)')).toBe('ngola-a-lenda-2026');
  expect(slugify('Acção à Noite')).toBe('accao-a-noite');
});
