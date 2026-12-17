import { Injectable } from '@nestjs/common';
import { RedisService } from '../infra/redis.service.js';

export const REALTIME_CHANNEL = 'zap:realtime';

export interface RealtimeMessage {
  room: string;
  event: string;
  data: unknown;
}

/**
 * Publica eventos no Redis. Todas as instâncias da API os recebem e entregam aos
 * seus próprios clientes, por isso também funciona a partir do worker.
 */
@Injectable()
export class RealtimePublisher {
  constructor(private readonly redis: RedisService) {}

  async session(id: string, event: 'seats.held' | 'seats.released' | 'seats.sold', seatIds: string[]) {
    if (seatIds.length) await this.publish({ room: `session:${id}`, event, data: { seatIds } });
  }

  order(
    id: string,
    event: 'payment.pending' | 'payment.succeeded' | 'payment.failed' | 'ticket.issued' | 'order.closed',
  ) {
    return this.publish({ room: `order:${id}`, event, data: {} });
  }

  /** staff:{cinemaId} (admission.recorded) e admin:{cinemaId} (sale.created), cap. 9.5. */
  async cinema(scope: 'staff' | 'admin', cinemaId: string, event: string, data: unknown = {}) {
    await this.publish({ room: `${scope}:${cinemaId}`, event, data });
    if (scope === 'admin') await this.publish({ room: 'admin:all', event, data: { ...(data as object), cinemaId } });
  }

  private async publish(message: RealtimeMessage) {
    await this.redis.client.publish(REALTIME_CHANNEL, JSON.stringify(message));
  }
}
