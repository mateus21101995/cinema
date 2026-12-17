import { createHmac, timingSafeEqual } from 'node:crypto';
import { requireSecret } from '../common/env.js';

export interface TicketPayload {
  o: string; // pedido
  s: string; // sessão
  n: number; // número de lugares
  v: number; // versão (RN-52)
}

const hmac = (data: string) =>
  createHmac('sha256', requireSecret('TICKET_SIGNING_SECRET')).update(data).digest();

const same = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);

/** ZC1.<base64url(payload)>.<base64url(hmac)> (RN-51, cap. 11.3) */
export function signTicket(payload: TicketPayload): string {
  const json = JSON.stringify(payload);
  return `ZC1.${Buffer.from(json).toString('base64url')}.${hmac(json).toString('base64url')}`;
}

/** Devolve o conteúdo, ou null se o QR foi alterado ou inventado. */
export function verifyTicket(token: string): TicketPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'ZC1') return null;
  const json = Buffer.from(parts[1], 'base64url').toString();
  const signature = Buffer.from(parts[2], 'base64url');
  // O descodificador ignora bits soltos no último carácter; exigir a forma
  // canónica garante que qualquer carácter alterado é recusado.
  if (Buffer.from(json).toString('base64url') !== parts[1]) return null;
  if (signature.toString('base64url') !== parts[2]) return null;
  return same(hmac(json), signature) ? (JSON.parse(json) as TicketPayload) : null;
}

/** Token que dá acesso a um pedido sem conta. Vai no link do bilhete. */
export const orderAccessToken = (orderId: string) =>
  hmac(`order-access:${orderId}`).toString('base64url');

export const canAccessOrder = (orderId: string, token: unknown) =>
  typeof token === 'string' && same(Buffer.from(orderAccessToken(orderId)), Buffer.from(token));
