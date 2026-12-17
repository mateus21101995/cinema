import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { cinemaScope } from '../../auth/auth.guard.js';
import type { Principal } from '../../auth/principal.js';
import { luandaDay, luandaDayRange } from '../../common/luanda.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { paging, period } from './common.js';
import type { AuditQuery, ReportQuery } from './insights.dto.js';
import { type Report, type ReportColumn } from './report-format.js';

const SOLD_SQL = Prisma.sql`o.status IN ('PAID', 'ISSUED', 'PARTIALLY_REFUNDED')`;
const LUANDA_DAY = (col: Prisma.Sql) => Prisma.sql`to_char(${col} + interval '1 hour', 'YYYY-MM-DD')`;
const n = (v: unknown) => Number(v ?? 0);

export const METHOD_LABEL: Record<string, string> = {
  MULTICAIXA_EXPRESS: 'Multicaixa Express',
  MULTICAIXA_REFERENCE: 'Referência Multicaixa',
  CARD: 'Cartão',
  WALLET: 'Carteira móvel',
  CASH: 'Dinheiro',
  TPA: 'TPA',
  CREDIT: 'Crédito em conta',
  POINTS: 'Pontos Cinema Fã',
};
const CHANNEL_LABEL: Record<string, string> = { ONLINE: 'Online', BOX_OFFICE: 'Bilheteira' };
const pct = (sold: number, capacity: number) => (capacity ? Math.round((sold / capacity) * 1000) / 10 : 0);

/** Painel (cap. 2.8), relatórios com exportação (cap. 3.5) e auditoria (cap. 12). */
@Injectable()
export class InsightsService {
  constructor(private readonly prisma: PrismaService) {}

  private cinemaSql(cinemaId: string | null) {
    return cinemaId ? Prisma.sql`AND r."cinemaId" = ${cinemaId}` : Prisma.empty;
  }

  // --- painel ----------------------------------------------------------------

  async dashboard(user: Principal, q: { cinemaId?: string; from?: string; to?: string }) {
    const cinemaId = cinemaScope(user, q.cinemaId);
    const p = period(q.from, q.to, 7);
    const where = Prisma.sql`${SOLD_SQL} AND o."paidAt" >= ${p.gte} AND o."paidAt" < ${p.lt} ${this.cinemaSql(cinemaId)}`;
    const from = Prisma.sql`FROM "Order" o JOIN "Session" s ON s.id = o."sessionId" JOIN "Room" r ON r.id = s."roomId"`;
    const tickets = Prisma.sql`(SELECT count(*) FROM "OrderItem" i WHERE i."orderId" = o.id)`;

    const [days, channels, movies, methods, occupancy, today, pendingRefunds] = await Promise.all([
      this.prisma.$queryRaw<{ day: string; channel: string; revenue: bigint; orders: bigint; tickets: bigint }[]>`
        SELECT ${LUANDA_DAY(Prisma.sql`o."paidAt"`)} AS day, o.channel::text AS channel,
               sum(o.total) AS revenue, count(*) AS orders, sum(${tickets}) AS tickets
        ${from} WHERE ${where} GROUP BY 1, 2`,
      this.prisma.$queryRaw<{ channel: string; revenue: bigint; orders: bigint; tickets: bigint }[]>`
        SELECT o.channel::text AS channel, sum(o.total) AS revenue, count(*) AS orders, sum(${tickets}) AS tickets
        ${from} WHERE ${where} GROUP BY 1`,
      this.prisma.$queryRaw<{ title: string; revenue: bigint; tickets: bigint }[]>`
        SELECT m.title, sum(o.total) AS revenue, sum(${tickets}) AS tickets
        ${from} JOIN "Movie" m ON m.id = s."movieId" WHERE ${where}
        GROUP BY m.id, m.title ORDER BY tickets DESC, revenue DESC LIMIT 5`,
      this.prisma.$queryRaw<{ method: string; amount: bigint; count: bigint }[]>`
        SELECT p.method::text AS method, sum(p.amount) AS amount, count(*) AS count
        FROM "Payment" p JOIN "Order" o ON o.id = p."orderId" JOIN "Session" s ON s.id = o."sessionId" JOIN "Room" r ON r.id = s."roomId"
        WHERE p.status = 'SUCCEEDED' AND p."confirmedAt" >= ${p.gte} AND p."confirmedAt" < ${p.lt} ${this.cinemaSql(cinemaId)}
        GROUP BY 1 ORDER BY amount DESC`,
      this.occupancyRows(cinemaId, p.gte, p.lt),
      this.todaySessions(cinemaId),
      this.prisma.refund.count({ where: { status: 'PENDING_APPROVAL', ...(cinemaId ? { order: { session: { room: { cinemaId } } } } : {}) } }),
    ]);

    const series = p.days.map((day) => {
      const rows = days.filter((d) => d.day === day);
      const sum = (ch: string | null, key: 'revenue' | 'tickets') => rows.filter((r) => !ch || r.channel === ch).reduce((s, r) => s + n(r[key]), 0);
      return {
        day,
        revenue: sum(null, 'revenue'),
        tickets: sum(null, 'tickets'),
        online: sum('ONLINE', 'revenue'),
        boxOffice: sum('BOX_OFFICE', 'revenue'),
      };
    });
    const byChannel = (['ONLINE', 'BOX_OFFICE'] as const).map((channel) => {
      const row = channels.find((c) => c.channel === channel);
      return { channel, label: CHANNEL_LABEL[channel], revenue: n(row?.revenue), orders: n(row?.orders), tickets: n(row?.tickets) };
    });
    const capacity = occupancy.reduce((s, r) => s + r.capacity, 0);
    const sold = occupancy.reduce((s, r) => s + r.sold, 0);
    return {
      period: { from: p.from, to: p.to },
      cinemaId,
      totals: {
        revenue: byChannel.reduce((s, c) => s + c.revenue, 0),
        orders: byChannel.reduce((s, c) => s + c.orders, 0),
        tickets: byChannel.reduce((s, c) => s + c.tickets, 0),
        occupancy: pct(sold, capacity),
        sessions: occupancy.length,
        pendingRefunds,
      },
      byChannel,
      series,
      topMovies: movies.map((m) => ({ title: m.title, revenue: n(m.revenue), tickets: n(m.tickets) })),
      byMethod: methods.map((m) => ({ method: m.method, label: METHOD_LABEL[m.method] ?? m.method, amount: n(m.amount), count: n(m.count) })),
      today,
    };
  }

  /** Sessões (não canceladas nem em rascunho) no período, com lotação e lugares vendidos. */
  private async occupancyRows(cinemaId: string | null, gte: Date, lt: Date) {
    const rows = await this.prisma.$queryRaw<
      { id: string; startsAt: Date; title: string; room: string; cinema: string; capacity: bigint; sold: bigint }[]
    >`
      SELECT s.id, s."startsAt", m.title, r.name AS room, c.name AS cinema,
        (SELECT count(*) FROM "Seat" st WHERE st."roomId" = r.id AND st.kind <> 'BLOCKED') AS capacity,
        (SELECT count(*) FROM "SoldSeat" ss WHERE ss."sessionId" = s.id) AS sold
      FROM "Session" s JOIN "Room" r ON r.id = s."roomId" JOIN "Cinema" c ON c.id = r."cinemaId" JOIN "Movie" m ON m.id = s."movieId"
      WHERE s.status NOT IN ('DRAFT', 'CANCELLED') AND s."startsAt" >= ${gte} AND s."startsAt" < ${lt} ${this.cinemaSql(cinemaId)}
      ORDER BY s."startsAt"`;
    return rows.map((r) => ({ ...r, capacity: n(r.capacity), sold: n(r.sold) }));
  }

  private async todaySessions(cinemaId: string | null) {
    const { gte, lt } = luandaDayRange(luandaDay(new Date()));
    const sessions = await this.prisma.session.findMany({
      where: { startsAt: { gte, lt }, status: { notIn: ['DRAFT'] }, ...(cinemaId ? { room: { cinemaId } } : {}) },
      orderBy: { startsAt: 'asc' },
      include: {
        movie: { select: { title: true } },
        room: { select: { name: true, cinema: { select: { name: true } }, _count: { select: { seats: { where: { kind: { not: 'BLOCKED' } } } } } } },
        _count: { select: { soldSeats: true } },
      },
    });
    return sessions.map((s) => ({
      id: s.id,
      startsAt: s.startsAt,
      status: s.status,
      format: s.format,
      movie: s.movie.title,
      room: s.room.name,
      cinema: s.room.cinema.name,
      capacity: s.room._count.seats,
      sold: s._count.soldSeats,
    }));
  }

  // --- relatórios ------------------------------------------------------------

  async report(user: Principal, kind: 'sales' | 'occupancy' | 'payments' | 'conflicts', q: ReportQuery): Promise<Report> {
    const cinemaId = cinemaScope(user, q.cinemaId);
    const p = period(q.from, q.to, 30);
    const cinema = cinemaId ? (await this.prisma.cinema.findUnique({ where: { id: cinemaId }, select: { name: true } }))?.name : 'Todos os cinemas';
    const meta = { from: p.from, to: p.to, cinema: cinema ?? '' };
    if (kind === 'sales') return { ...meta, ...(await this.sales(cinemaId, p, q.groupBy ?? 'day')) };
    if (kind === 'occupancy') return { ...meta, ...(await this.occupancy(cinemaId, p, q.groupBy ?? 'session')) };
    if (kind === 'payments') return { ...meta, ...(await this.paymentsReport(cinemaId, p, q.groupBy ?? 'method')) };
    return { ...meta, ...(await this.conflicts(cinemaId, p)) };
  }

  private async sales(cinemaId: string | null, p: ReturnType<typeof period>, groupBy: string) {
    if (groupBy === 'method') {
      const rows = await this.prisma.$queryRaw<{ method: string; orders: bigint; tickets: bigint; amount: bigint }[]>`
        SELECT p.method::text AS method, count(DISTINCT o.id) AS orders,
          sum((SELECT count(*) FROM "OrderItem" i WHERE i."orderId" = o.id)) AS tickets, sum(p.amount) AS amount
        FROM "Payment" p JOIN "Order" o ON o.id = p."orderId" JOIN "Session" s ON s.id = o."sessionId" JOIN "Room" r ON r.id = s."roomId"
        WHERE p.status = 'SUCCEEDED' AND ${SOLD_SQL} AND o."paidAt" >= ${p.gte} AND o."paidAt" < ${p.lt} ${this.cinemaSql(cinemaId)}
        GROUP BY 1 ORDER BY amount DESC`;
      const columns: ReportColumn[] = [
        { key: 'label', label: 'Método', kind: 'text' },
        { key: 'orders', label: 'Pedidos', kind: 'int' },
        { key: 'tickets', label: 'Bilhetes', kind: 'int' },
        { key: 'revenue', label: 'Receita (Kz)', kind: 'kz' },
      ];
      const data = rows.map((r) => ({ label: METHOD_LABEL[r.method] ?? r.method, orders: n(r.orders), tickets: n(r.tickets), revenue: n(r.amount) }));
      return { title: 'Vendas por método de pagamento', groupBy, columns, rows: data, totals: sumRow(columns, data) };
    }

    const key: Record<string, { select: Prisma.Sql; title: string; label: string }> = {
      day: { select: LUANDA_DAY(Prisma.sql`o."paidAt"`), title: 'Vendas por dia', label: 'Dia' },
      movie: { select: Prisma.sql`m.title`, title: 'Vendas por filme', label: 'Filme' },
      session: {
        select: Prisma.sql`to_char(s."startsAt" + interval '1 hour', 'YYYY-MM-DD HH24:MI') || ' · ' || m.title || ' · ' || r.name`,
        title: 'Vendas por sessão',
        label: 'Sessão',
      },
      room: { select: Prisma.sql`c.name || ' · ' || r.name`, title: 'Vendas por sala', label: 'Sala' },
      channel: { select: Prisma.sql`o.channel::text`, title: 'Vendas por canal', label: 'Canal' },
    };
    const g = key[groupBy] ?? key.day;
    const rows = await this.prisma.$queryRaw<
      { label: string; orders: bigint; tickets: bigint; subtotal: bigint; discount: bigint; fees: bigint; revenue: bigint }[]
    >`
      SELECT ${g.select} AS label, count(*) AS orders,
        sum((SELECT count(*) FROM "OrderItem" i WHERE i."orderId" = o.id)) AS tickets,
        sum(o.subtotal) AS subtotal, sum(o.discount + o."pointsDiscount") AS discount, sum(o."serviceFee") AS fees, sum(o.total) AS revenue
      FROM "Order" o JOIN "Session" s ON s.id = o."sessionId" JOIN "Room" r ON r.id = s."roomId"
        JOIN "Cinema" c ON c.id = r."cinemaId" JOIN "Movie" m ON m.id = s."movieId"
      WHERE ${SOLD_SQL} AND o."paidAt" >= ${p.gte} AND o."paidAt" < ${p.lt} ${this.cinemaSql(cinemaId)}
      GROUP BY 1 ORDER BY ${groupBy === 'movie' || groupBy === 'room' ? Prisma.sql`revenue DESC` : Prisma.sql`1`}`;
    const columns: ReportColumn[] = [
      { key: 'label', label: g.label, kind: 'text' },
      { key: 'orders', label: 'Pedidos', kind: 'int' },
      { key: 'tickets', label: 'Bilhetes', kind: 'int' },
      { key: 'subtotal', label: 'Bilhetes e snacks (Kz)', kind: 'kz' },
      { key: 'discount', label: 'Descontos (Kz)', kind: 'kz' },
      { key: 'fees', label: 'Taxas de serviço (Kz)', kind: 'kz' },
      { key: 'revenue', label: 'Receita (Kz)', kind: 'kz' },
    ];
    const data = rows.map((r) => ({
      label: groupBy === 'channel' ? (CHANNEL_LABEL[r.label] ?? r.label) : r.label,
      orders: n(r.orders),
      tickets: n(r.tickets),
      subtotal: n(r.subtotal),
      discount: n(r.discount),
      fees: n(r.fees),
      revenue: n(r.revenue),
    }));
    return { title: g.title, groupBy, columns, rows: data, totals: sumRow(columns, data) };
  }

  private async occupancy(cinemaId: string | null, p: ReturnType<typeof period>, groupBy: string) {
    const sessions = await this.occupancyRows(cinemaId, p.gte, p.lt);
    const labelOf = (s: (typeof sessions)[number]) =>
      groupBy === 'movie'
        ? s.title
        : groupBy === 'room'
          ? `${s.cinema} · ${s.room}`
          : groupBy === 'day'
            ? luandaDay(s.startsAt)
            : `${luandaDay(s.startsAt)} ${new Date(s.startsAt.getTime() + 3_600_000).toISOString().slice(11, 16)} · ${s.title} · ${s.room}`;
    const groups = new Map<string, { label: string; sessions: number; capacity: number; sold: number }>();
    for (const s of sessions) {
      const label = labelOf(s);
      const g = groups.get(label) ?? { label, sessions: 0, capacity: 0, sold: 0 };
      g.sessions += 1;
      g.capacity += s.capacity;
      g.sold += s.sold;
      groups.set(label, g);
    }
    const rows = [...groups.values()].map((g) => ({ ...g, occupancy: pct(g.sold, g.capacity) }));
    if (groupBy === 'movie' || groupBy === 'room') rows.sort((a, b) => b.occupancy - a.occupancy);
    const columns: ReportColumn[] = [
      { key: 'label', label: { movie: 'Filme', room: 'Sala', day: 'Dia' }[groupBy] ?? 'Sessão', kind: 'text' },
      { key: 'sessions', label: 'Sessões', kind: 'int' },
      { key: 'capacity', label: 'Lugares', kind: 'int' },
      { key: 'sold', label: 'Vendidos', kind: 'int' },
      { key: 'occupancy', label: 'Ocupação (%)', kind: 'pct' },
    ];
    const totals = sumRow(columns, rows);
    totals.occupancy = pct(Number(totals.sold), Number(totals.capacity));
    return { title: 'Ocupação', groupBy, columns, rows, totals };
  }

  private async paymentsReport(cinemaId: string | null, p: ReturnType<typeof period>, groupBy: string) {
    const byDay = groupBy === 'day';
    const label = byDay ? LUANDA_DAY(Prisma.sql`p."confirmedAt"`) : Prisma.sql`p.method::text`;
    const [received, refunded] = await Promise.all([
      this.prisma.$queryRaw<{ label: string; count: bigint; amount: bigint }[]>`
        SELECT ${label} AS label, count(*) AS count, sum(p.amount) AS amount
        FROM "Payment" p JOIN "Order" o ON o.id = p."orderId" JOIN "Session" s ON s.id = o."sessionId" JOIN "Room" r ON r.id = s."roomId"
        WHERE p.status IN ('SUCCEEDED', 'REFUND_PENDING', 'REFUNDED') AND p."confirmedAt" >= ${p.gte} AND p."confirmedAt" < ${p.lt} ${this.cinemaSql(cinemaId)}
        GROUP BY 1`,
      // Reembolsos feitos no período: ao método original, ou ao crédito da conta. Os pagamentos
      // RN-33 (recebidos sem lugares) contam como devolvidos na totalidade.
      this.prisma.$queryRaw<{ label: string; amount: bigint }[]>`
        SELECT label, sum(amount) AS amount FROM (
          SELECT ${byDay ? LUANDA_DAY(Prisma.sql`f."createdAt"`) : Prisma.sql`COALESCE(p.method::text, 'CREDIT')`} AS label, f.amount
          FROM "Refund" f LEFT JOIN "Payment" p ON p.id = f."paymentId" JOIN "Order" o ON o.id = f."orderId"
            JOIN "Session" s ON s.id = o."sessionId" JOIN "Room" r ON r.id = s."roomId"
          WHERE f.status IN ('APPROVED', 'DONE') AND f."createdAt" >= ${p.gte} AND f."createdAt" < ${p.lt} ${this.cinemaSql(cinemaId)}
          UNION ALL
          SELECT ${byDay ? LUANDA_DAY(Prisma.sql`p."confirmedAt"`) : Prisma.sql`p.method::text`} AS label, p.amount
          FROM "Payment" p JOIN "Order" o ON o.id = p."orderId" JOIN "Session" s ON s.id = o."sessionId" JOIN "Room" r ON r.id = s."roomId"
          WHERE p.status IN ('REFUND_PENDING', 'REFUNDED') AND p."confirmedAt" >= ${p.gte} AND p."confirmedAt" < ${p.lt} ${this.cinemaSql(cinemaId)}
        ) x GROUP BY 1`,
    ]);
    const labels = new Set([...received.map((r) => r.label), ...refunded.map((r) => r.label)]);
    const rows = [...labels]
      .sort()
      .map((l) => {
        const amount = n(received.find((r) => r.label === l)?.amount);
        const back = n(refunded.find((r) => r.label === l)?.amount);
        return { label: byDay ? l : (METHOD_LABEL[l] ?? l), count: n(received.find((r) => r.label === l)?.count), amount, refunded: back, net: amount - back };
      });
    const columns: ReportColumn[] = [
      { key: 'label', label: byDay ? 'Dia' : 'Método', kind: 'text' },
      { key: 'count', label: 'Pagamentos', kind: 'int' },
      { key: 'amount', label: 'Recebido (Kz)', kind: 'kz' },
      { key: 'refunded', label: 'Reembolsado (Kz)', kind: 'kz' },
      { key: 'net', label: 'Líquido (Kz)', kind: 'kz' },
    ];
    return { title: 'Pagamentos', groupBy, columns, rows, totals: sumRow(columns, rows) };
  }

  /** RN-58: o mesmo bilhete lido em dois postos sem internet. */
  private async conflicts(cinemaId: string | null, p: ReturnType<typeof period>) {
    const scans = await this.prisma.scan.findMany({
      where: { conflict: true, scannedAt: { gte: p.gte, lt: p.lt }, ...(cinemaId ? { cinemaId } : {}) },
      orderBy: { scannedAt: 'desc' },
      take: 2000,
      include: { staff: { select: { name: true } }, order: { select: { code: true } } },
    });
    const columns: ReportColumn[] = [
      { key: 'when', label: 'Leitura', kind: 'text' },
      { key: 'code', label: 'Pedido', kind: 'text' },
      { key: 'post', label: 'Posto', kind: 'text' },
      { key: 'staff', label: 'Funcionário', kind: 'text' },
      { key: 'result', label: 'Resultado', kind: 'text' },
      { key: 'admitted', label: 'Entradas', kind: 'int' },
    ];
    const rows = scans.map((s) => ({
      when: new Date(s.scannedAt.getTime() + 3_600_000).toISOString().slice(0, 16).replace('T', ' '),
      code: s.order?.code ?? '',
      post: s.post,
      staff: s.staff.name,
      result: s.result,
      admitted: s.admitted,
    }));
    return { title: 'Conflitos de leituras offline', groupBy: 'scan', columns, rows, totals: { when: 'Total', admitted: rows.reduce((t, r) => t + r.admitted, 0) } };
  }

  // --- auditoria -------------------------------------------------------------

  async auditLog(user: Principal, q: AuditQuery) {
    const scope = cinemaScope(user, q.cinemaId);
    const { skip, take, page, pageSize } = paging(q, 50);
    const and: Prisma.AuditLogWhereInput[] = [];
    if (scope) {
      // Acções no cinema, ou feitas por quem trabalha no cinema (ex.: reembolsos registados sem cinema).
      const staff = await this.prisma.user.findMany({ where: { cinemaId: scope, role: { not: 'CUSTOMER' } }, select: { id: true } });
      and.push({ OR: [{ cinemaId: scope }, { actorId: { in: staff.map((s) => s.id) } }] });
    }
    if (q.actorId) and.push({ actorId: q.actorId });
    if (q.entity) and.push({ entity: q.entity });
    if (q.entityId) and.push({ entityId: q.entityId });
    if (q.action) and.push({ action: { contains: q.action, mode: 'insensitive' } });
    if (q.from || q.to) {
      const p = period(q.from, q.to, 1);
      and.push({ createdAt: { gte: p.gte, lt: p.lt } });
    }
    const where = { AND: and };
    const [rows, total, entities] = await Promise.all([
      this.prisma.auditLog.findMany({ where, skip, take, orderBy: { createdAt: 'desc' } }),
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.groupBy({ by: ['entity'], where: scope ? and[0] : {}, orderBy: { entity: 'asc' } }),
    ]);
    const ids = [...new Set(rows.map((r) => r.actorId))];
    const actors = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true, role: true } });
    const byId = new Map(actors.map((a) => [a.id, a]));
    return {
      page,
      pageSize,
      total,
      entities: entities.map((e) => e.entity),
      items: rows.map((r) => ({
        id: r.id,
        action: r.action,
        entity: r.entity,
        entityId: r.entityId,
        before: r.before,
        after: r.after,
        reason: r.reason,
        cinemaId: r.cinemaId,
        createdAt: r.createdAt,
        actor: byId.get(r.actorId) ?? { id: r.actorId, name: r.actorId === 'system' ? 'Sistema' : 'Desconhecido', email: null, role: null },
      })),
    };
  }
}

function sumRow(columns: ReportColumn[], rows: Record<string, string | number>[]) {
  const totals: Record<string, string | number> = { [columns[0].key]: 'Total' };
  for (const c of columns.slice(1)) {
    if (c.kind === 'int' || c.kind === 'kz') totals[c.key] = rows.reduce((s, r) => s + Number(r[c.key] ?? 0), 0);
  }
  return totals;
}
