import type { OrderStatus, ScanKind, ScanResult, SessionStatus, TicketType } from '@prisma/client';
import { luandaDay, MINUTE_MS } from '../common/luanda.js';

/** RN-53: a entrada abre 60 minutos antes do início e fecha 30 minutos depois. */
export const OPENS_BEFORE_MIN = 60;
export const CLOSES_AFTER_MIN = 30;

/** Pedidos que dão entrada. Reservas por pagar ficam PENDING/AWAITING_PAYMENT até pagarem na bilheteira. */
export const ADMISSIBLE: readonly OrderStatus[] = ['PAID', 'ISSUED'];

export type Reason =
  | 'OK'
  | 'PARTIAL' // parte das pessoas já entrou (RN-55)
  | 'USED'
  | 'BAD_SIGNATURE'
  | 'UNKNOWN_CODE'
  | 'OLD_VERSION' // RN-52
  | 'NOT_PAID'
  | 'EXPIRED'
  | 'CANCELLED'
  | 'REFUNDED'
  | 'SESSION_CANCELLED'
  | 'OTHER_CINEMA' // RN-56
  | 'OTHER_ROOM' // RN-56
  | 'OTHER_DAY'
  | 'TOO_EARLY'
  | 'TOO_LATE'
  | 'NO_SNACKS';

export interface Verdict {
  result: ScanResult;
  reason: Reason;
  title: string;
  detail?: string;
}

/** HH:MM em Luanda. */
export const luandaTime = (d: Date) =>
  new Intl.DateTimeFormat('pt-PT', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Luanda' }).format(d);

const luandaDate = (d: Date) =>
  new Intl.DateTimeFormat('pt-PT', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Africa/Luanda' }).format(d);

/**
 * Código escrito à mão ou por um leitor que funciona como teclado. Aceita "zc 4b7k2m", "ZC4B7K2M"
 * e "ZC-4B7K2M"; devolve "ZC-4B7K2M" ou null.
 */
export function normalizeCode(raw: string): string | null {
  const clean = raw.toUpperCase().replace(/[^0-9A-Z]/g, '');
  const body = clean.startsWith('ZC') ? clean.slice(2) : clean;
  return /^[0-9A-Z]{5,8}$/.test(body) ? `ZC-${body}` : null;
}

export interface OrderFacts {
  status: OrderStatus;
  cancelReason: string | null;
  cancelledAt: Date | null;
  cinemaId: string;
  cinemaName: string;
  roomId: string;
  roomName: string;
  startsAt: Date;
  endsAt: Date;
  sessionStatus: SessionStatus;
  items: { admittedAt: Date | null }[];
  snacks: { deliveredAt: Date | null }[];
}

export interface PostFacts {
  kind: ScanKind;
  cinemaId: string | null;
  roomId: string | null;
}

const v = (result: ScanResult, reason: Reason, title: string, detail?: string): Verdict => ({ result, reason, title, detail });

/**
 * Regras da leitura (cap. 11.1, RN-53 a RN-57), por esta ordem: estado do pedido, cinema, dia, sala
 * do posto, janela horária e entradas já feitas. A assinatura e a versão do QR são verificadas antes.
 */
export function evaluate(order: OrderFacts, post: PostFacts, now = new Date()): Verdict {
  const when = order.cancelledAt ? ` em ${luandaDate(order.cancelledAt)}` : '';
  const why = order.cancelReason ? `${order.cancelReason}.` : '';
  if (order.status === 'REFUNDED' || order.status === 'PARTIALLY_REFUNDED') {
    return v('CANCELLED', 'REFUNDED', 'Reembolsado', `${why} Reembolsado${when}.`.trim());
  }
  if (order.status === 'CANCELLED') {
    return v('CANCELLED', 'CANCELLED', 'Cancelado', `${why} Cancelado${when}.`.trim());
  }
  if (order.status === 'EXPIRED' || order.status === 'FAILED') {
    return v('CANCELLED', 'EXPIRED', 'Pedido não pago', 'O pagamento não foi concluído. Não entra.');
  }
  if (!ADMISSIBLE.includes(order.status)) {
    return v('CANCELLED', 'NOT_PAID', 'Reserva por pagar', 'Tem de pagar na bilheteira antes de entrar.');
  }
  if (order.sessionStatus === 'CANCELLED') {
    return v('CANCELLED', 'SESSION_CANCELLED', 'Sessão cancelada', 'Esta sessão foi cancelada. Encaminha para a bilheteira.');
  }
  const at = `${order.roomName}, ${luandaDate(order.startsAt)} às ${luandaTime(order.startsAt)}`;
  if (post.cinemaId && order.cinemaId !== post.cinemaId) {
    return v('WRONG_SESSION', 'OTHER_CINEMA', 'Bilhete de outro cinema', `${order.cinemaName}: ${at}.`);
  }
  if (luandaDay(order.startsAt) !== luandaDay(now)) {
    return v('WRONG_SESSION', 'OTHER_DAY', 'Sessão de outro dia', `O bilhete é para ${at}.`);
  }
  if (post.kind === 'DOOR' && post.roomId && post.roomId !== order.roomId) {
    return v('WRONG_ROOM', 'OTHER_ROOM', 'Sala errada', `O bilhete é da ${order.roomName}, às ${luandaTime(order.startsAt)}.`);
  }
  const opens = new Date(order.startsAt.getTime() - OPENS_BEFORE_MIN * MINUTE_MS);
  // O bar entrega até ao fim da sessão (RN-62); a porta fecha 30 minutos depois do início.
  const closes = post.kind === 'BAR' ? order.endsAt : new Date(order.startsAt.getTime() + CLOSES_AFTER_MIN * MINUTE_MS);
  if (now < opens) {
    return v('OUT_OF_WINDOW', 'TOO_EARLY', 'Ainda é cedo', `Entrada a partir das ${luandaTime(opens)} (sessão às ${luandaTime(order.startsAt)}, ${order.roomName}).`);
  }
  if (now > closes) {
    return post.kind === 'BAR'
      ? v('OUT_OF_WINDOW', 'TOO_LATE', 'A sessão já terminou', 'Os snacks não levantados até ao fim da sessão não são entregues.')
      : v('OUT_OF_WINDOW', 'TOO_LATE', `A sessão começou há mais de ${CLOSES_AFTER_MIN} min`, `Começou às ${luandaTime(order.startsAt)}. Não entra.`);
  }
  if (post.kind === 'BAR') {
    if (!order.snacks.length) return v('VALID', 'NO_SNACKS', 'Sem snacks', 'Este pedido não tem snacks.');
    if (order.snacks.every((s) => s.deliveredAt)) return v('ALREADY_USED', 'USED', 'Snacks já entregues');
    return v('VALID', 'OK', 'Snacks por entregar');
  }
  const admitted = order.items.filter((i) => i.admittedAt).length;
  if (admitted === order.items.length) return v('ALREADY_USED', 'USED', 'Já utilizado');
  if (admitted) {
    return v('VALID', 'PARTIAL', 'Válido', `${admitted} de ${order.items.length} já entraram. Faltam ${order.items.length - admitted}.`);
  }
  return v('VALID', 'OK', 'Válido');
}

const TYPE_WARNING: Partial<Record<TicketType, (n: number) => string>> = {
  STUDENT: (n) => `Estudante: pedir o cartão de estudante válido${n > 1 ? ` (${n} bilhetes)` : ''}.`,
  CHILD: (n) => `Criança: até 12 anos${n > 1 ? ` (${n} bilhetes)` : ''}.`,
  SENIOR: (n) => `Sénior: a partir de 65 anos${n > 1 ? ` (${n} bilhetes)` : ''}.`,
};

/** Avisos para o porteiro (RN-21, RN-22, classificação etária). */
export function warningsFor(ageRating: number, types: TicketType[]): { code: string; message: string }[] {
  const out: { code: string; message: string }[] = [];
  for (const type of ['STUDENT', 'CHILD', 'SENIOR'] as const) {
    const n = types.filter((t) => t === type).length;
    if (n) out.push({ code: type, message: TYPE_WARNING[type]!(n) });
  }
  if (ageRating >= 16 && types.includes('CHILD')) {
    out.push({ code: 'CHILD_NOT_ALLOWED', message: `Filme M/${ageRating}: bilhetes de criança não são permitidos (RN-22).` });
  }
  if (ageRating >= 12) out.push({ code: 'AGE_RATING', message: `Filme M/${ageRating}: confirmar a idade em caso de dúvida.` });
  return out;
}
