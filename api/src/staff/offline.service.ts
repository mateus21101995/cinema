import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Principal } from '../auth/principal.js';
import { AuditService } from '../audit/audit.service.js';
import { DAY_MS, luandaDay, luandaDayRange } from '../common/luanda.js';
import { PrismaService } from '../infra/prisma.service.js';
import { PointsService } from '../loyalty/points.service.js';
import { signTicket } from '../tickets/ticket-token.js';
import { ADMISSIBLE } from './scan-rules.js';
import type { OfflineScanDto } from './staff.dto.js';
import { StaffService, staffCinema } from './staff.service.js';

/** SHA-256 em hexadecimal: o dispositivo compara o hash do QR lido com a lista (cap. 11.3). */
export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

export type SyncStatus = 'applied' | 'conflict' | 'duplicate' | 'recorded' | 'rejected';

/**
 * Modo sem internet (RN-58). O pacote do dia não traz a chave de assinatura: traz o hash de cada QR
 * válido e o dispositivo compara. As leituras feitas sem rede voltam por /staff/offline-sync.
 */
@Injectable()
export class OfflineService {
  private readonly logger = new Logger('Offline');

  constructor(
    private readonly prisma: PrismaService,
    private readonly staff: StaffService,
    private readonly points: PointsService,
    private readonly audit: AuditService,
  ) {}

  async pack(user: Principal) {
    const cinemaId = staffCinema(user);
    const now = new Date();
    const day = luandaDayRange(luandaDay(now));
    const [cinema, sessions] = await Promise.all([
      this.prisma.cinema.findUniqueOrThrow({ where: { id: cinemaId }, select: { id: true, name: true } }),
      this.prisma.session.findMany({
        where: { startsAt: day, status: { not: 'DRAFT' }, room: { cinemaId } },
        include: { movie: { select: { title: true, ageRating: true } }, room: { select: { id: true, name: true } } },
        orderBy: { startsAt: 'asc' },
      }),
    ]);
    const orders = await this.prisma.order.findMany({
      where: { sessionId: { in: sessions.map((s) => s.id) }, status: { in: [...ADMISSIBLE, 'CANCELLED', 'REFUNDED', 'PARTIALLY_REFUNDED'] } },
      include: { items: { include: { seat: true } }, snacks: { include: { snack: true } } },
    });
    const staffIds = [...new Set(orders.flatMap((o) => o.items.map((i) => i.admittedBy)).filter((id): id is string => !!id))];
    const names = new Map((await this.prisma.user.findMany({ where: { id: { in: staffIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    const token = (o: (typeof orders)[number], v: number) => signTicket({ o: o.id, s: o.sessionId, n: o.items.length, v });

    return {
      generatedAt: now,
      // Válido até ao fim do dia de Luanda: no dia seguinte é preciso descarregar outro.
      validUntil: day.lt,
      cinema,
      sessions: sessions.map((s) => ({
        id: s.id,
        startsAt: s.startsAt,
        endsAt: s.endsAt,
        format: s.format,
        status: s.status,
        movie: s.movie,
        room: s.room,
      })),
      orders: orders.map((o) => {
        const admissible = ADMISSIBLE.includes(o.status);
        return {
          id: o.id,
          sessionId: o.sessionId,
          status: o.status,
          cancelReason: o.cancelReason,
          cancelledAt: o.cancelledAt,
          // Pedidos cancelados: o QR que o cliente tem é o da versão anterior ao cancelamento.
          hash: sha256(token(o, admissible ? o.qrVersion : Math.max(1, o.qrVersion - 1))),
          codeHash: sha256(o.code),
          items: o.items
            .slice()
            .sort((a, b) => a.seat.y - b.seat.y || a.seat.x - b.seat.x)
            .map((i) => ({
              id: i.id,
              seat: `${i.seat.row}${i.seat.number}`,
              seatKind: i.seat.kind,
              ticketType: i.ticketType,
              admittedAt: i.admittedAt,
              staff: i.admittedBy ? (names.get(i.admittedBy) ?? null) : null,
            })),
          snacks: o.snacks.map((s) => ({ id: s.id, name: s.snack.name, emoji: s.snack.emoji, quantity: s.quantity, deliveredAt: s.deliveredAt })),
        };
      }),
    };
  }

  /** Aplica as leituras feitas sem rede. Idempotente pelo clientId; marca conflitos (RN-58). */
  async sync(user: Principal, scans: OfflineScanDto[]) {
    const cinemaId = staffCinema(user);
    const results: { clientId: string; status: SyncStatus; admitted: number; message?: string }[] = [];
    const touched = new Set<string>();
    for (const scan of scans.slice().sort((a, b) => a.scannedAt.localeCompare(b.scannedAt))) {
      try {
        const r = await this.syncOne(user, cinemaId, scan);
        if (r.sessionId && r.admitted) touched.add(r.sessionId);
        results.push({ clientId: scan.clientId, status: r.status, admitted: r.admitted, message: r.message });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          results.push({ clientId: scan.clientId, status: 'duplicate', admitted: 0 });
          continue;
        }
        this.logger.error(error);
        throw error;
      }
    }
    for (const sessionId of touched) await this.staff.publishCounters(cinemaId, sessionId, user.post);
    return { results, conflicts: results.filter((r) => r.status === 'conflict').length };
  }

  private async syncOne(user: Principal, cinemaId: string, s: OfflineScanDto): Promise<{ status: SyncStatus; admitted: number; sessionId?: string; message?: string }> {
    if (await this.prisma.scan.findUnique({ where: { clientId: s.clientId }, select: { id: true } })) return { status: 'duplicate', admitted: 0 };
    // A hora do dispositivo não pode estar no futuro nem ter mais de um dia.
    const now = Date.now();
    const scannedAt = new Date(Math.min(now, Math.max(now - DAY_MS, new Date(s.scannedAt).getTime())));
    const base = { clientId: s.clientId, staffId: user.id, cinemaId, post: user.post ?? '', kind: s.kind, result: s.result, offline: true, scannedAt };

    return this.prisma.$transaction(async (tx) => {
      if (!s.orderId) {
        await tx.scan.create({ data: base });
        return { status: 'recorded' as const, admitted: 0 };
      }
      const order = await this.staff.lock(tx, s.orderId, cinemaId).catch(() => null);
      if (!order) {
        await tx.scan.create({ data: base });
        return { status: 'rejected' as const, admitted: 0, message: 'Pedido desconhecido ou de outro cinema.' };
      }
      const door = s.kind === 'DOOR' && !!s.itemIds?.length;
      const bar = s.kind === 'BAR' && !!s.snackIds?.length;
      if ((door && user.role === 'STAFF_BAR') || (bar && user.role === 'STAFF_DOOR')) {
        await tx.scan.create({ data: { ...base, orderId: order.id } });
        return { status: 'rejected' as const, admitted: 0, message: 'Este perfil não pode registar esta leitura.' };
      }
      let admitted = 0;
      let conflict = false;
      // Um pedido cancelado entretanto: a entrada fica registada como conflito para o gestor ver.
      const admissible = ADMISSIBLE.includes(order.status);
      if (door) {
        const ids = new Set(s.itemIds);
        const items = order.items.filter((i) => ids.has(i.id));
        const free = items.filter((i) => !i.admittedAt).map((i) => i.id);
        conflict = !admissible || free.length < ids.size;
        if (admissible && free.length) {
          ({ count: admitted } = await tx.orderItem.updateMany({
            where: { id: { in: free }, admittedAt: null },
            data: { admittedAt: scannedAt, admittedBy: user.id },
          }));
          await this.points.earnForOrder(tx, order.id);
        }
      }
      if (bar) {
        const ids = new Set(s.snackIds);
        const snacks = order.snacks.filter((x) => ids.has(x.id));
        const free = snacks.filter((x) => !x.deliveredAt).map((x) => x.id);
        conflict = !admissible || free.length < ids.size;
        if (admissible && free.length) {
          await tx.orderSnack.updateMany({ where: { id: { in: free }, deliveredAt: null }, data: { deliveredAt: scannedAt } });
        }
      }
      await tx.scan.create({ data: { ...base, orderId: order.id, admitted, conflict } });
      if (door || bar) {
        await this.audit.log(
          user,
          { action: door ? 'admission.offline' : 'snacks.offline', entity: 'Order', entityId: order.id, after: { itemIds: s.itemIds, snackIds: s.snackIds, scannedAt, conflict, post: user.post }, cinemaId },
          tx,
        );
      }
      return {
        status: conflict ? ('conflict' as const) : door || bar ? ('applied' as const) : ('recorded' as const),
        admitted,
        sessionId: order.sessionId,
        message: conflict ? (admissible ? 'Já tinha entrado noutro posto.' : 'O pedido foi cancelado entretanto.') : undefined,
      };
    });
  }

  /** Relatório de conflitos para o gestor (RN-58): o mesmo bilhete lido em dois postos sem rede. */
  async conflicts(cinemaId: string | null, days = 7) {
    const scans = await this.prisma.scan.findMany({
      where: { conflict: true, scannedAt: { gte: new Date(Date.now() - days * DAY_MS) }, ...(cinemaId ? { cinemaId } : {}) },
      include: {
        staff: { select: { name: true } },
        order: { include: { session: { include: { movie: { select: { title: true } }, room: { select: { name: true } } } }, items: { include: { seat: true } } } },
      },
      orderBy: { scannedAt: 'desc' },
      take: 200,
    });
    const orderIds = [...new Set(scans.map((s) => s.orderId).filter((id): id is string => !!id))];
    const others = await this.prisma.scan.findMany({
      where: { orderId: { in: orderIds }, result: 'VALID', OR: [{ admitted: { gt: 0 } }, { kind: 'BAR' }] },
      include: { staff: { select: { name: true } } },
      orderBy: { scannedAt: 'asc' },
    });
    return scans.map((s) => ({
      id: s.id,
      scannedAt: s.scannedAt,
      kind: s.kind,
      post: s.post,
      staff: s.staff.name,
      order: s.order && {
        id: s.order.id,
        code: s.order.code,
        status: s.order.status,
        movie: s.order.session.movie.title,
        room: s.order.session.room.name,
        startsAt: s.order.session.startsAt,
        seats: s.order.items.map((i) => `${i.seat.row}${i.seat.number}`),
      },
      // Entradas registadas para o mesmo pedido (quem ganhou).
      admissions: others
        .filter((o) => o.orderId === s.orderId && o.id !== s.id)
        .map((o) => ({ at: o.scannedAt, post: o.post, staff: o.staff.name, offline: o.offline, admitted: o.admitted, kind: o.kind })),
    }));
  }
}
