import { HttpStatus, Injectable } from '@nestjs/common';
import type { Order, OrderStatus } from '@prisma/client';
import { BusinessError } from '../common/errors.js';
import { luandaDay } from '../common/luanda.js';
import { PrismaService, Tx } from '../infra/prisma.service.js';
import { PointsService } from '../loyalty/points.service.js';
import { RealtimePublisher } from '../realtime/realtime.publisher.js';
import { HoldStore } from '../seats/hold.store.js';

/** Dia (Luanda) a que conta o stock do bar: o dia da sessão. */
export const stockDay = (startsAt: Date) => new Date(`${luandaDay(startsAt)}T00:00:00Z`);

/** Transições de pedidos não pagos para um estado final, com libertação do que reservaram. */
@Injectable()
export class OrderLifecycle {
  constructor(
    private readonly prisma: PrismaService,
    private readonly holds: HoldStore,
    private readonly realtime: RealtimePublisher,
    private readonly points: PointsService,
  ) {}

  /**
   * Fecha um pedido se ainda estiver no estado `from`. Devolve o stock do bar e o
   * uso do código promocional exactamente uma vez, por depender dessa transição.
   */
  async closeUnpaid(
    tx: Tx,
    orderId: string,
    from: 'PENDING' | 'AWAITING_PAYMENT',
    to: Extract<OrderStatus, 'EXPIRED' | 'FAILED' | 'CANCELLED'>,
  ): Promise<boolean> {
    const { count } = await tx.order.updateMany({ where: { id: orderId, status: from }, data: { status: to } });
    if (!count) return false;
    await this.adjustResources(tx, orderId, -1);
    await this.returnAccountFunds(tx, orderId);
    return true;
  }

  /** Soma (+1) ou devolve (-1) o stock do bar e o uso da promoção de um pedido. */
  async adjustResources(tx: Tx, orderId: string, sign: 1 | -1) {
    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      include: { snacks: { orderBy: { snackId: 'asc' } }, session: { select: { startsAt: true } } },
    });
    const day = stockDay(order.session.startsAt);
    for (const { snackId, quantity } of order.snacks) {
      await tx.snackUsage.update({
        where: { snackId_day: { snackId, day } },
        data: { used: { increment: sign * quantity } },
      });
    }
    if (order.promotionId) {
      await tx.promotion.update({
        where: { id: order.promotionId },
        data: { usedCount: { increment: sign } },
      });
    }
  }

  /** Pontos ZAP Fã e crédito da conta usados num pedido que não chegou a ser pago voltam ao cliente (RN-72). */
  private async returnAccountFunds(tx: Tx, orderId: string) {
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { userId: true, pointsUsed: true, creditUsed: true } });
    if (!order.userId) return;
    if (order.pointsUsed) await this.points.reverseForOrder(tx, orderId);
    if (order.creditUsed) await tx.user.update({ where: { id: order.userId }, data: { credit: { increment: order.creditUsed } } });
  }

  /** Cancela o pedido PENDENTE de uma reserva que vai ser substituída ou libertada. */
  async cancelForHold(holdId: string) {
    const orders = await this.prisma.order.findMany({
      where: { holdId, status: { in: ['PENDING', 'AWAITING_PAYMENT'] } },
    });
    for (const order of orders) {
      if (order.reservation) {
        throw new BusinessError('ALREADY_RESERVED', 'Estes lugares já têm uma reserva confirmada.', HttpStatus.CONFLICT);
      }
      const cancelled =
        order.status === 'PENDING' &&
        (await this.prisma.$transaction((tx) => this.closeUnpaid(tx, order.id, 'PENDING', 'CANCELLED')));
      if (!cancelled) {
        throw new BusinessError(
          'PAYMENT_IN_PROGRESS',
          'Há um pagamento em curso para estes lugares. Espera que termine.',
          HttpStatus.CONFLICT,
        );
      }
    }
  }

  /** Liberta os lugares de um pedido que terminou sem venda e avisa os clientes. */
  async releaseSeats(order: Pick<Order, 'id' | 'holdId' | 'sessionId'>) {
    const items = await this.prisma.orderItem.findMany({ where: { orderId: order.id }, select: { seatId: true } });
    const released = await this.holds.release(order.holdId, order.sessionId, items.map((i) => i.seatId));
    await this.realtime.session(order.sessionId, 'seats.released', released);
    await this.realtime.order(order.id, 'order.closed');
  }
}
