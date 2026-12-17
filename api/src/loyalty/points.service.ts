import { Injectable } from '@nestjs/common';
import { BusinessError } from '../common/errors.js';
import { PrismaService, Tx } from '../infra/prisma.service.js';
import { SettingsService } from '../infra/settings.service.js';

/** Níveis do cartão ZAP Fã, pelos pontos ganhos nos últimos 12 meses (o documento não os define). */
export const LEVELS = [
  { name: 'Fã', from: 0 },
  { name: 'Prata', from: 500 },
  { name: 'Ouro', from: 1500 },
] as const;

/**
 * Cartão ZAP Fã (RN-70 a RN-72). Cada ganho é uma linha com validade e saldo por usar
 * ("remaining"); gastar consome primeiro os ganhos que expiram mais cedo.
 * User.points é o saldo actual, mantido na mesma transacção que o histórico.
 */
@Injectable()
export class PointsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  /** RN-70: 1 ponto por cada 100 Kz pagos, sem a taxa de serviço. Chamado ao validar a entrada. */
  async earnForOrder(tx: Tx, orderId: string) {
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId } });
    if (!order.userId) return 0;
    const already = await tx.pointsLedger.count({ where: { orderId, reason: 'EARN' } });
    if (already) return 0;
    const perKz = await this.settings.get('points.perKz');
    const months = await this.settings.get('points.validityMonths');
    // Pago em dinheiro: o total menos a taxa e menos o que foi pago com crédito.
    const points = Math.floor(Math.max(0, order.total - order.serviceFee - order.creditUsed) / perKz);
    if (points <= 0) return 0;
    const expiresAt = new Date();
    expiresAt.setMonth(expiresAt.getMonth() + months);
    await tx.pointsLedger.create({
      data: { userId: order.userId, orderId, delta: points, remaining: points, reason: 'EARN', expiresAt },
    });
    await tx.user.update({ where: { id: order.userId }, data: { points: { increment: points } } });
    return points;
  }

  /** RN-71: quantos Kz valem os pontos pedidos. Só blocos inteiros de 100 pontos. */
  async valueOf(points: number) {
    const block = await this.settings.get('points.redeemBlock');
    const value = await this.settings.get('points.redeemValueKz');
    if (points % block !== 0) throw new BusinessError('POINTS_BLOCK', `Os pontos usam-se em blocos de ${block}.`);
    return (points / block) * value;
  }

  /** Gasta pontos num pedido. Falha se o saldo não chegar. */
  async redeem(tx: Tx, userId: string, orderId: string, points: number) {
    if (points <= 0) return;
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.points < points) throw new BusinessError('NOT_ENOUGH_POINTS', 'Não tens pontos suficientes.');
    let left = points;
    const grants = await tx.pointsLedger.findMany({
      where: { userId, remaining: { gt: 0 }, expiresAt: { gt: new Date() } },
      orderBy: { expiresAt: 'asc' },
    });
    for (const g of grants) {
      if (!left) break;
      const used = Math.min(left, g.remaining);
      await tx.pointsLedger.update({ where: { id: g.id }, data: { remaining: { decrement: used } } });
      left -= used;
    }
    if (left) throw new BusinessError('NOT_ENOUGH_POINTS', 'Não tens pontos suficientes.');
    await tx.pointsLedger.create({ data: { userId, orderId, delta: -points, reason: 'REDEEM' } });
    await tx.user.update({ where: { id: userId }, data: { points: { decrement: points } } });
  }

  /**
   * RN-72: em cancelamento ou reembolso, retira os pontos ganhos com o pedido e devolve os usados.
   * Os pontos devolvidos voltam com nova validade de 12 meses.
   */
  async reverseForOrder(tx: Tx, orderId: string) {
    const entries = await tx.pointsLedger.findMany({ where: { orderId, reason: { in: ['EARN', 'REDEEM'] } } });
    const reversed = await tx.pointsLedger.count({ where: { orderId, reason: { in: ['EARN_REVERSED', 'REDEEM_RETURNED'] } } });
    if (reversed) return;
    const months = await this.settings.get('points.validityMonths');
    for (const e of entries) {
      if (e.reason === 'EARN') {
        // Só se pode retirar o que ainda não foi gasto nem expirou.
        const take = Math.min(e.remaining, (await tx.user.findUniqueOrThrow({ where: { id: e.userId } })).points);
        await tx.pointsLedger.update({ where: { id: e.id }, data: { remaining: { decrement: take } } });
        await tx.pointsLedger.create({ data: { userId: e.userId, orderId, delta: -take, reason: 'EARN_REVERSED' } });
        await tx.user.update({ where: { id: e.userId }, data: { points: { decrement: take } } });
      } else {
        const back = -e.delta;
        const expiresAt = new Date();
        expiresAt.setMonth(expiresAt.getMonth() + months);
        await tx.pointsLedger.create({
          data: { userId: e.userId, orderId, delta: back, remaining: back, reason: 'REDEEM_RETURNED', expiresAt },
        });
        await tx.user.update({ where: { id: e.userId }, data: { points: { increment: back } } });
      }
    }
  }

  /** RN-71: retira o saldo por usar dos ganhos que passaram a validade. Corre no worker. */
  async expire() {
    const due = await this.prisma.pointsLedger.findMany({
      where: { remaining: { gt: 0 }, expiresAt: { lte: new Date() } },
      take: 500,
    });
    for (const g of due) {
      await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.pointsLedger.updateMany({ where: { id: g.id, remaining: g.remaining }, data: { remaining: 0 } });
        if (!count) return;
        await tx.pointsLedger.create({ data: { userId: g.userId, delta: -g.remaining, reason: 'EXPIRED' } });
        await tx.user.update({ where: { id: g.userId }, data: { points: { decrement: g.remaining } } });
      });
    }
    return due.length;
  }

  async summary(userId: string) {
    const yearAgo = new Date();
    yearAgo.setFullYear(yearAgo.getFullYear() - 1);
    const [user, earned, history] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { points: true } }),
      this.prisma.pointsLedger.aggregate({ where: { userId, reason: 'EARN', createdAt: { gte: yearAgo } }, _sum: { delta: true } }),
      this.prisma.pointsLedger.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 100 }),
    ]);
    const earnedYear = earned._sum.delta ?? 0;
    const level = [...LEVELS].reverse().find((l) => earnedYear >= l.from)!;
    const next = LEVELS.find((l) => l.from > earnedYear);
    const expiringSoon = await this.prisma.pointsLedger.aggregate({
      where: { userId, remaining: { gt: 0 }, expiresAt: { lte: new Date(Date.now() + 30 * 86_400_000) } },
      _sum: { remaining: true },
    });
    return {
      points: user.points,
      valueKz: (Math.floor(user.points / (await this.settings.get('points.redeemBlock'))) * (await this.settings.get('points.redeemValueKz'))),
      level: level.name,
      earnedLast12Months: earnedYear,
      nextLevel: next ? { name: next.name, pointsMissing: next.from - earnedYear } : null,
      expiringIn30Days: expiringSoon._sum.remaining ?? 0,
      history: history.map((h) => ({ id: h.id, delta: h.delta, reason: h.reason, orderId: h.orderId, createdAt: h.createdAt, expiresAt: h.expiresAt })),
    };
  }
}
