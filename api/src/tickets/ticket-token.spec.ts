import { canAccessOrder, orderAccessToken, signTicket, verifyTicket } from './ticket-token.js';

describe('RN-51: QR assinado', () => {
  beforeAll(() => {
    process.env.TICKET_SIGNING_SECRET = 'a'.repeat(64);
  });
  const payload = { o: 'ord_1', s: 'ses_1', n: 2, v: 1 };

  it('aceita o QR original', () => {
    expect(verifyTicket(signTicket(payload))).toEqual(payload);
  });

  it('recusa o QR com qualquer carácter alterado', () => {
    const token = signTicket(payload);
    for (let i = 0; i < token.length; i++) {
      const changed = token.slice(0, i) + (token[i] === 'A' ? 'B' : 'A') + token.slice(i + 1);
      expect(verifyTicket(changed), `posição ${i}`).toBeNull();
    }
  });

  it('recusa lixo e QR assinado com outra chave', () => {
    const token = signTicket(payload);
    process.env.TICKET_SIGNING_SECRET = 'b'.repeat(64);
    expect(verifyTicket(token)).toBeNull();
    process.env.TICKET_SIGNING_SECRET = 'a'.repeat(64);
    for (const bad of ['', 'ZC1', 'ZC1..', 'ZC-48371', 'ZC2.a.b']) expect(verifyTicket(bad)).toBeNull();
  });

  it('o token de acesso só abre o seu pedido', () => {
    expect(canAccessOrder('a', orderAccessToken('a'))).toBe(true);
    expect(canAccessOrder('b', orderAccessToken('a'))).toBe(false);
    expect(canAccessOrder('a', undefined)).toBe(false);
  });
});
