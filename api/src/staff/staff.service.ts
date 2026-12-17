import { HttpStatus, Injectable } from '@nestjs/common';
import type { Prisma, ScanKind, ScanResult } from '@prisma/client';
import { forbidden } from '../auth/auth.guard.js';
import type { Principal } from '../auth/principal.js';
import { AuditService } from '../audit/audit.service.js';
import { BusinessError, notFound } from '../common/errors.js';
import { luandaDay, luandaDayRange } from '../common/luanda.js';
import { PrismaService, Tx } from '../infra/prisma.service.js';
import { PointsService } from '../loyalty/points.service.js';
import { RealtimePublisher } from '../realtime/realtime.publisher.js';
import { verifyTicket } from '../tickets/ticket-token.js';
import { ADMISSIBLE, evaluate, normalizeCode, warningsFor, type OrderFacts, type Reason, type Verdict } from './scan-rules.js';

export const ORDER_SCAN = {
  session: { include: { movie: true, room: { include: { cinema: true } } } },
  items: { include: { seat: true } },
  snacks: { include: { snack: true } },
} satisfies Prisma.OrderInclude;

export type ScanOrder = Prisma.OrderGetPayload<{ include: typeof ORDER_SCAN }>;

export interface Counters {
  sessionId: string;
  sold: number;
  admitted: number;
}

export const facts = (o: ScanOrder): OrderFacts => ({
  status: o.status,
  cancelReason: o.cancelReason,
  cancelledAt: o.cancelledAt,
  cinemaId: o.session.room.cinemaId,
  cinemaName: o.session.room.cinema.name,
  roomId: o.session.roomId,
  roomName: o.session.room.name,
  startsAt: o.session.startsAt,
  endsAt: o.session.endsAt,
  sessionStatus: o.session.status,
  items: o.items,
  snacks: o.snacks,
});

/** Posto de trabalho: o Bar lê sempre snacks e o Porteiro sempre entradas (cap. 1.3). */
export function kindFor(user: Principal, requested?: ScanKind): ScanKind {
  if (user.role === 'STAFF_BAR') return 'BAR';
  if (user.role === 'STAFF_DOOR') return 'DOOR';
  return requested ?? (/\bbar\b/i.test(user.post ?? '') ? 'BAR' : 'DOOR');
}

export const staffCinema = (user: Principal) => {
  if (!user.cinemaId) throw forbidden('Esta sessão de trabalho não está ligada a um cinema.');
  return user.cinemaId;
};

const seatLabel = (s: { row: string; number: number }) => `${s.row}${s.number}`;

@Injectable()
export class StaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly points: PointsService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimePublisher,
  ) {}

  /** POST /staff/scan (cap. 5.3, 11.1). Cada leitura fica registada, incluindo as falsificadas. */
  async scan(user: Principal, input: { token?: string; code?: string; kind?: ScanKind }) {
    const cinemaId = staffCinema(user);
    const kind = kindFor(user, input.kind);
    const raw = (input.token || input.code || '').trim();
    if (!raw) throw new BusinessError('SCAN_EMPTY', 'Lê um QR code ou escreve o código do bilhete.');

    let order: ScanOrder | null = null;
    let verdict: Verdict | null = null;
    // Um leitor USB escreve o conteúdo do QR como se fosse teclado: pode chegar em "code".
    if (raw.startsWith('ZC1.')) {
      const payload = verifyTicket(raw);
      if (payload) order = await this.prisma.order.findUnique({ where: { id: payload.o }, include: ORDER_SCAN });
      if (!payload || !order) {
        verdict = invalid('BAD_SIGNATURE');
        order = null;
      } else if (ADMISSIBLE.includes(order.status) && (payload.v !== order.qrVersion || payload.s !== order.sessionId || payload.n !== order.items.length)) {
        // RN-52: depois de uma troca, o QR anterior deixa de valer.
        verdict = invalid('OLD_VERSION');
      }
    } else {
      const code = normalizeCode(raw);
      if (code) order = await this.prisma.order.findUnique({ where: { code }, include: ORDER_SCAN });
      if (!order) verdict = invalid('UNKNOWN_CODE');
    }
    verdict ??= evaluate(facts(order!), { kind, cinemaId, roomId: user.roomId ?? null });

    // Bilhetes de outro cinema: só o necessário para encaminhar o cliente (RN-56).
    const sameCinema = order && order.session.room.cinemaId === cinemaId;
    const scan = await this.prisma.scan.create({
      data: { orderId: sameCinema ? order!.id : null, staffId: user.id, cinemaId, post: user.post ?? '', kind, result: verdict.result },
    });
    const base = { scanId: scan.id, kind, ...verdict };
    if (!order) return { ...base, order: null };
    if (!sameCinema) return { ...base, order: null, ...this.summary(order) };
    if (verdict.reason === 'OLD_VERSION') return { ...base, order: null, ...this.summary(order) };
    const view = await this.view(order);
    if (verdict.result === 'ALREADY_USED') {
      // RN-54: hora, posto e funcionário da primeira entrada (ou da entrega, no bar).
      const snack = view.snacks.find((s) => s.deliveredAt);
      const first = kind === 'BAR' ? snack && { at: snack.deliveredAt, post: snack.post, staff: snack.staff } : view.firstAdmission;
      const at = first?.at;
      if (first && at) base.detail = [`${kind === 'BAR' ? 'Entregues' : 'Entrou'} às ${hhmm(at)}`, first.post, first.staff].filter(Boolean).join(' · ');
    }
    return { ...base, ...view };
  }

  /** POST /staff/admissions: entrada total ou parcial (RN-54, RN-55), pontos na primeira entrada (RN-70). */
  async admit(user: Principal, input: { orderId: string; itemIds: string[] }) {
    const cinemaId = staffCinema(user);
    const now = new Date();
    const wanted = new Set(input.itemIds);
    const { sessionId, admitted, points } = await this.prisma.$transaction(async (tx) => {
      const order = await this.lock(tx, input.orderId, cinemaId);
      const verdict = evaluate(facts(order), { kind: 'DOOR', cinemaId, roomId: user.roomId ?? null }, now);
      if (verdict.result !== 'VALID' && verdict.result !== 'ALREADY_USED') {
        throw new BusinessError(`SCAN_${verdict.result}`, [verdict.title, verdict.detail].filter(Boolean).join('. '), HttpStatus.UNPROCESSABLE_ENTITY, { result: verdict.result, reason: verdict.reason });
      }
      const items = order.items.filter((i) => wanted.has(i.id));
      if (items.length !== wanted.size) throw new BusinessError('INVALID_ITEMS', 'Esses lugares não são deste bilhete.');
      const used = items.filter((i) => i.admittedAt);
      if (used.length) throw this.alreadyUsed(used.map((i) => seatLabel(i.seat)), used[0].admittedAt!);
      // O bloqueio da linha do pedido serializa dois postos ao mesmo tempo; a condição
      // "admittedAt IS NULL" garante o uso único mesmo assim (RN-54).
      const { count } = await tx.orderItem.updateMany({
        where: { orderId: order.id, id: { in: [...wanted] }, admittedAt: null },
        data: { admittedAt: now, admittedBy: user.id },
      });
      if (count !== wanted.size) throw this.alreadyUsed([], now);
      const earned = await this.points.earnForOrder(tx, order.id);
      await tx.scan.create({
        data: { orderId: order.id, staffId: user.id, cinemaId, post: user.post ?? '', kind: 'DOOR', result: 'VALID', admitted: count, scannedAt: now },
      });
      await this.audit.log(user, { action: 'admission.recorded', entity: 'Order', entityId: order.id, after: { seats: items.map((i) => seatLabel(i.seat)), post: user.post }, cinemaId }, tx);
      return { sessionId: order.sessionId, admitted: count, points: earned };
    });
    const counters = await this.publishCounters(cinemaId, sessionId, user.post);
    const order = await this.prisma.order.findUniqueOrThrow({ where: { id: input.orderId }, include: ORDER_SCAN });
    return { admitted, pointsEarned: points, counters, items: (await this.view(order)).items };
  }

  /** POST /staff/snacks/deliver: uso único, à parte da entrada na sala (RN-57). */
  async deliverSnacks(user: Principal, input: { orderId: string; snackIds?: string[] }) {
    const cinemaId = staffCinema(user);
    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const order = await this.lock(tx, input.orderId, cinemaId);
      const verdict = evaluate(facts(order), { kind: 'BAR', cinemaId, roomId: null }, now);
      if (verdict.result !== 'VALID' && verdict.result !== 'ALREADY_USED') {
        throw new BusinessError(`SCAN_${verdict.result}`, [verdict.title, verdict.detail].filter(Boolean).join('. '), HttpStatus.UNPROCESSABLE_ENTITY, { result: verdict.result, reason: verdict.reason });
      }
      const wanted = input.snackIds ? new Set(input.snackIds) : null;
      const snacks = wanted ? order.snacks.filter((s) => wanted.has(s.id)) : order.snacks.filter((s) => !s.deliveredAt);
      if (wanted && snacks.length !== wanted.size) throw new BusinessError('INVALID_SNACKS', 'Esses produtos não são deste pedido.');
      if (!order.snacks.length) throw new BusinessError('NO_SNACKS', 'Este pedido não tem snacks.');
      const done = snacks.filter((s) => s.deliveredAt);
      if (done.length || !snacks.length) {
        const at = (done[0] ?? order.snacks.find((s) => s.deliveredAt))?.deliveredAt ?? now;
        throw new BusinessError('ALREADY_USED', `Snacks já entregues às ${hhmm(at)}.`, HttpStatus.CONFLICT, { deliveredAt: at });
      }
      const { count } = await tx.orderSnack.updateMany({ where: { id: { in: snacks.map((s) => s.id) }, deliveredAt: null }, data: { deliveredAt: now } });
      if (count !== snacks.length) throw new BusinessError('ALREADY_USED', 'Snacks já entregues.', HttpStatus.CONFLICT);
      await tx.scan.create({
        data: { orderId: order.id, staffId: user.id, cinemaId, post: user.post ?? '', kind: 'BAR', result: 'VALID', admitted: 0, scannedAt: now },
      });
      await this.audit.log(user, { action: 'snacks.delivered', entity: 'Order', entityId: order.id, after: { snacks: snacks.map((s) => `${s.quantity}x ${s.snack.name}`), post: user.post }, cinemaId }, tx);
      return count;
    });
    const order = await this.prisma.order.findUniqueOrThrow({ where: { id: input.orderId }, include: ORDER_SCAN });
    return { delivered: result, snacks: (await this.view(order)).snacks };
  }

  /** GET /staff/sessions/today: sessões do dia do cinema (ou da sala do posto) com vendidos e entradas. */
  async sessionsToday(user: Principal, all = false) {
    const cinemaId = staffCinema(user);
    const sessions = await this.prisma.session.findMany({
      where: {
        startsAt: luandaDayRange(luandaDay(new Date())),
        status: { not: 'DRAFT' },
        room: { cinemaId },
        ...(user.roomId && !all ? { roomId: user.roomId } : {}),
      },
      include: { movie: { select: { title: true, ageRating: true, posterUrl: true } }, room: { select: { id: true, name: true } } },
      orderBy: { startsAt: 'asc' },
    });
    const counters = await this.counters(sessions.map((s) => s.id));
    const capacity = await this.capacity(sessions.map((s) => s.roomId));
    return sessions.map((s) => ({
      id: s.id,
      startsAt: s.startsAt,
      endsAt: s.endsAt,
      format: s.format,
      status: s.status,
      movie: s.movie,
      room: s.room,
      capacity: capacity.get(s.roomId) ?? 0,
      sold: counters.get(s.id)?.sold ?? 0,
      admitted: counters.get(s.id)?.admitted ?? 0,
    }));
  }

  /** Salas do cinema, para escolher o posto ("Entrada Sala 3"). */
  rooms(user: Principal) {
    return this.prisma.room.findMany({ where: { cinemaId: staffCinema(user) }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  }

  /** Lugares vendidos e entradas por sessão (pedidos pagos). */
  async counters(sessionIds: string[]): Promise<Map<string, Counters>> {
    if (!sessionIds.length) return new Map();
    const rows = await this.prisma.$queryRaw<{ sessionId: string; sold: number; admitted: number }[]>`
      SELECT o."sessionId", COUNT(*)::int AS sold, COUNT(i."admittedAt")::int AS admitted
      FROM "OrderItem" i JOIN "Order" o ON o.id = i."orderId"
      WHERE o."sessionId" = ANY(${sessionIds}) AND o.status::text IN ('PAID', 'ISSUED')
      GROUP BY o."sessionId"`;
    return new Map(rows.map((r) => [r.sessionId, r]));
  }

  /** admission.recorded no canal staff:{cinemaId}, com os contadores da sessão (cap. 9.5). */
  async publishCounters(cinemaId: string, sessionId: string, post?: string) {
    const counters = (await this.counters([sessionId])).get(sessionId) ?? { sessionId, sold: 0, admitted: 0 };
    await this.realtime.cinema('staff', cinemaId, 'admission.recorded', { ...counters, post });
    return counters;
  }

  private async capacity(roomIds: string[]) {
    const rows = await this.prisma.seat.groupBy({ by: ['roomId'], where: { roomId: { in: [...new Set(roomIds)] }, kind: { not: 'BLOCKED' } }, _count: true });
    return new Map(rows.map((r) => [r.roomId, r._count]));
  }

  /** Bloqueia o pedido até ao fim da transacção e confirma que é do cinema do funcionário (RN-56). */
  async lock(tx: Tx, orderId: string, cinemaId: string): Promise<ScanOrder> {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
    const order = await tx.order.findUnique({ where: { id: orderId }, include: ORDER_SCAN });
    if (!order) throw notFound('Pedido');
    if (order.session.room.cinemaId !== cinemaId) throw forbidden('Este bilhete é de outro cinema.');
    return order;
  }

  private alreadyUsed(seats: string[], at: Date) {
    const which = seats.length ? ` (${seats.join(', ')})` : '';
    return new BusinessError('ALREADY_USED', `Já utilizado${which}: entrou às ${hhmm(at)}.`, HttpStatus.CONFLICT, { seats, at });
  }

  /** Só filme, sessão e sala: para bilhetes de outro cinema ou QR substituído. */
  private summary(order: ScanOrder) {
    const { session } = order;
    return {
      movie: { title: session.movie.title, ageRating: session.movie.ageRating, posterUrl: session.movie.posterUrl },
      session: { id: session.id, startsAt: session.startsAt, endsAt: session.endsAt, format: session.format, roomId: session.roomId, room: session.room.name, cinema: session.room.cinema.name },
    };
  }

  /** O que o porteiro vê: lugares e snacks com o estado, avisos e quem fez a primeira entrada. */
  async view(order: ScanOrder) {
    const admissions = await this.prisma.scan.findMany({
      where: { orderId: order.id, result: 'VALID', OR: [{ admitted: { gt: 0 } }, { kind: 'BAR' }] },
      include: { staff: { select: { name: true } } },
      orderBy: { scannedAt: 'asc' },
    });
    const by = (staffId: string | null, at: Date | null) => {
      const scan = at && admissions.find((s) => s.staffId === staffId && s.scannedAt.getTime() === at.getTime());
      return scan ? { staff: scan.staff.name, post: scan.post } : { staff: null, post: null };
    };
    const items = order.items
      .slice()
      .sort((a, b) => a.seat.y - b.seat.y || a.seat.x - b.seat.x)
      .map((i) => ({ id: i.id, seat: seatLabel(i.seat), seatKind: i.seat.kind, ticketType: i.ticketType, admittedAt: i.admittedAt, ...by(i.admittedBy, i.admittedAt) }));
    const firstAt = items.map((i) => i.admittedAt).filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime())[0];
    const first = firstAt && items.find((i) => i.admittedAt?.getTime() === firstAt.getTime());
    const bar = admissions.filter((s) => s.kind === 'BAR');
    const snacks = order.snacks.map((s) => {
      const who = s.deliveredAt && bar.find((b) => b.scannedAt.getTime() === s.deliveredAt!.getTime());
      return { id: s.id, name: s.snack.name, emoji: s.snack.emoji, quantity: s.quantity, deliveredAt: s.deliveredAt, staff: who ? who.staff.name : null, post: who ? who.post : null };
    });
    const counters = (await this.counters([order.sessionId])).get(order.sessionId) ?? { sessionId: order.sessionId, sold: 0, admitted: 0 };
    return {
      order: { id: order.id, code: order.code, status: order.status, channel: order.channel },
      ...this.summary(order),
      items,
      snacks,
      warnings: warningsFor(order.session.movie.ageRating, order.items.map((i) => i.ticketType)),
      firstAdmission: first ? { at: first.admittedAt, staff: first.staff, post: first.post } : null,
      counters,
    };
  }
}

export const hhmm = (d: Date) =>
  new Intl.DateTimeFormat('pt-PT', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Luanda' }).format(d);

const INVALID: Partial<Record<Reason, [string, string]>> = {
  BAD_SIGNATURE: ['QR inválido', 'QR não reconhecido ou alterado. Não entra.'],
  UNKNOWN_CODE: ['Código não encontrado', 'Confirma o código escrito no bilhete (ex.: ZC-4B7K2M).'],
  OLD_VERSION: ['QR substituído', 'Este QR já não vale: o bilhete foi trocado. O cliente deve mostrar o QR novo.'],
};

const invalid = (reason: Reason): Verdict => {
  const [title, detail] = INVALID[reason]!;
  return { result: 'INVALID_SIGNATURE' satisfies ScanResult, reason, title, detail };
};
