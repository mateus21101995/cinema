import { evaluate, normalizeCode, warningsFor, type OrderFacts, type PostFacts } from './scan-rules.js';

const startsAt = new Date('2026-12-16T18:00:00Z'); // 19:00 em Luanda
const order = (over: Partial<OrderFacts> = {}): OrderFacts => ({
  status: 'ISSUED',
  cancelReason: null,
  cancelledAt: null,
  cinemaId: 'c1',
  cinemaName: 'Cinema Belas',
  roomId: 'r1',
  roomName: 'Sala 1',
  startsAt,
  endsAt: new Date(startsAt.getTime() + 120 * 60_000),
  sessionStatus: 'PUBLISHED',
  items: [{ admittedAt: null }, { admittedAt: null }],
  snacks: [],
  ...over,
});
const door: PostFacts = { kind: 'DOOR', cinemaId: 'c1', roomId: null };
const at = (min: number) => new Date(startsAt.getTime() + min * 60_000);

describe('regras da leitura', () => {
  it('RN-53: aceita de 60 minutos antes a 30 minutos depois do início', () => {
    expect(evaluate(order(), door, at(-60)).result).toBe('VALID');
    expect(evaluate(order(), door, at(30)).result).toBe('VALID');
    const early = evaluate(order(), door, at(-61));
    expect(early).toMatchObject({ result: 'OUT_OF_WINDOW', reason: 'TOO_EARLY' });
    expect(early.detail).toContain('a partir das 18:00');
    expect(evaluate(order(), door, at(31))).toMatchObject({ result: 'OUT_OF_WINDOW', reason: 'TOO_LATE', title: 'A sessão começou há mais de 30 min' });
  });

  it('RN-56: outro cinema e sala errada com a sala e a hora correctas', () => {
    expect(evaluate(order(), { ...door, cinemaId: 'c2' }, at(0))).toMatchObject({ result: 'WRONG_SESSION', reason: 'OTHER_CINEMA' });
    const room = evaluate(order(), { ...door, roomId: 'r2' }, at(0));
    expect(room).toMatchObject({ result: 'WRONG_ROOM', title: 'Sala errada' });
    expect(room.detail).toBe('O bilhete é da Sala 1, às 19:00.');
    // O bar não está ligado a uma sala.
    expect(evaluate(order({ snacks: [{ deliveredAt: null }] }), { kind: 'BAR', cinemaId: 'c1', roomId: 'r2' }, at(0)).result).toBe('VALID');
  });

  it('sessão de outro dia', () => {
    expect(evaluate(order(), door, at(24 * 60))).toMatchObject({ result: 'WRONG_SESSION', reason: 'OTHER_DAY' });
  });

  it('reservas por pagar, cancelados e reembolsados não entram', () => {
    expect(evaluate(order({ status: 'PENDING' }), door, at(0))).toMatchObject({ result: 'CANCELLED', reason: 'NOT_PAID' });
    const cancelled = evaluate(order({ status: 'CANCELLED', cancelReason: 'Pedido do cliente', cancelledAt: at(-600) }), door, at(0));
    expect(cancelled).toMatchObject({ result: 'CANCELLED', reason: 'CANCELLED' });
    expect(cancelled.detail).toMatch(/^Pedido do cliente\. Cancelado em /);
    expect(evaluate(order({ status: 'REFUNDED' }), door, at(0)).reason).toBe('REFUNDED');
  });

  it('RN-54/RN-55: parcial continua válido; todos dentro é "Já utilizado"', () => {
    expect(evaluate(order({ items: [{ admittedAt: at(-5) }, { admittedAt: null }] }), door, at(0))).toMatchObject({ result: 'VALID', reason: 'PARTIAL' });
    expect(evaluate(order({ items: [{ admittedAt: at(-5) }, { admittedAt: at(-5) }] }), door, at(0))).toMatchObject({ result: 'ALREADY_USED' });
  });

  it('RN-57: snacks entregues uma vez, no bar até ao fim da sessão', () => {
    const bar: PostFacts = { kind: 'BAR', cinemaId: 'c1', roomId: null };
    expect(evaluate(order({ snacks: [{ deliveredAt: at(0) }] }), bar, at(10)).result).toBe('ALREADY_USED');
    expect(evaluate(order({ snacks: [{ deliveredAt: null }] }), bar, at(100)).result).toBe('VALID');
    expect(evaluate(order({ snacks: [{ deliveredAt: null }] }), bar, at(121)).result).toBe('OUT_OF_WINDOW');
  });

  it('códigos escritos à mão', () => {
    expect(normalizeCode('zc 4b7k2m')).toBe('ZC-4B7K2M');
    expect(normalizeCode('ZC-4B7K2M')).toBe('ZC-4B7K2M');
    expect(normalizeCode('4B7K2M')).toBe('ZC-4B7K2M');
    expect(normalizeCode('x')).toBeNull();
  });

  it('RN-21/RN-22: avisos de estudante, criança e classificação etária', () => {
    const codes = warningsFor(16, ['STUDENT', 'STUDENT', 'CHILD', 'NORMAL']).map((w) => w.code);
    expect(codes).toEqual(['STUDENT', 'CHILD', 'CHILD_NOT_ALLOWED', 'AGE_RATING']);
    expect(warningsFor(6, ['NORMAL'])).toEqual([]);
  });
});
