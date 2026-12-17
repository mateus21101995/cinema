import { childAllowed, discountFor, priceTable, PriceRuleLike, seatPrices } from './pricing.js';

const rules: PriceRuleLike[] = [
  { format: 'F2D', ticketType: 'NORMAL', weekday: 2, amount: 2500 },
  { format: 'F2D', ticketType: 'NORMAL', weekday: null, amount: 3500 },
  { format: 'F2D', ticketType: 'STUDENT', weekday: null, amount: 2800 },
  { format: 'VIP', ticketType: 'NORMAL', weekday: null, amount: 7500 },
];

describe('preços', () => {
  it('RN-20: o preço do dia da semana ganha ao geral', () => {
    expect(priceTable(rules, 'F2D', 3)).toEqual({ NORMAL: 3500, STUDENT: 2800 });
    expect(priceTable(rules, 'F2D', 2)).toEqual({ NORMAL: 2500, STUDENT: 2800 });
  });

  it('lugar VIP numa sala normal: tabela VIP ou suplemento, conforme a configuração', () => {
    const table = { mode: 'VIP_TABLE', surcharge: 1500 } as const;
    const surcharge = { mode: 'SURCHARGE', surcharge: 1500 } as const;
    expect(seatPrices(rules, 'F2D', 'VIP', 3, table)).toEqual({ NORMAL: 7500 });
    expect(seatPrices(rules, 'F2D', 'VIP', 3, surcharge)).toEqual({ NORMAL: 5000, STUDENT: 4300 });
    expect(seatPrices(rules, 'F2D', 'VIP', 2, surcharge)).toEqual({ NORMAL: 4000, STUDENT: 4300 });
    expect(seatPrices(rules, 'F2D', 'STANDARD', 3, surcharge)).toEqual({ NORMAL: 3500, STUDENT: 2800 });
    expect(seatPrices(rules, 'F2D', 'ACCESSIBLE', 3, table)).toEqual({ NORMAL: 3500, STUDENT: 2800 });
    expect(seatPrices(rules, 'VIP', 'STANDARD', 3, surcharge)).toEqual({ NORMAL: 7500 });
  });

  it('RN-22: M/16 e M/18 sem bilhete de Criança', () => {
    expect([6, 12, 14, 16, 18].map(childAllowed)).toEqual([true, true, true, false, false]);
  });

  it('RN-25/RN-27: desconto inteiro e limitado ao subtotal', () => {
    expect(discountFor({ kind: 'PERCENT', value: 10 }, 10_805)).toBe(1080);
    expect(discountFor({ kind: 'FIXED', value: 1000 }, 10_800)).toBe(1000);
    expect(discountFor({ kind: 'FIXED', value: 5000 }, 3500)).toBe(3500);
  });
});
