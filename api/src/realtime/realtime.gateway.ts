import { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConnectedSocket, MessageBody, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Redis } from 'ioredis';
import { Server, Socket } from 'socket.io';
import { redisUrl } from '../infra/redis.service.js';
import { verifyAccess } from '../auth/tokens.js';
import { canAccessOrder } from '../tickets/ticket-token.js';
import { REALTIME_CHANNEL, type RealtimeMessage } from './realtime.publisher.js';

// Eventos de expiração da base de dados Redis em uso (redis://host:6379/<n>).
const EXPIRED = `__keyevent@${Number(new URL(redisUrl()).pathname.slice(1)) || 0}__:expired`;

@WebSocketGateway()
export class RealtimeGateway implements OnModuleInit, OnModuleDestroy {
  @WebSocketServer()
  private readonly server: Server;
  // Uma ligação em modo de subscrição não pode executar outros comandos.
  private readonly subscriber = new Redis(redisUrl());

  async onModuleInit() {
    this.subscriber.on('message', (channel, message) => {
      if (channel === REALTIME_CHANNEL) {
        const { room, event, data } = JSON.parse(message) as RealtimeMessage;
        this.server?.to(room).emit(event, data);
        return;
      }
      // RN-15: a chave de um lugar expirou, o lugar ficou livre.
      const [prefix, sessionId, seatId] = message.split(':');
      if (prefix === 'hold' && seatId) {
        this.server?.to(`session:${sessionId}`).emit('seats.released', { seatIds: [seatId] });
      }
    });
    await this.subscriber.subscribe(REALTIME_CHANNEL, EXPIRED);
  }

  @SubscribeMessage('session.join')
  async joinSession(@ConnectedSocket() socket: Socket, @MessageBody() body: { sessionId?: unknown }) {
    if (typeof body?.sessionId === 'string') await socket.join(`session:${body.sessionId}`);
    return { ok: true };
  }

  @SubscribeMessage('order.join')
  async joinOrder(@ConnectedSocket() socket: Socket, @MessageBody() body: { orderId?: unknown; token?: unknown }) {
    const { orderId, token } = body ?? {};
    const ok = typeof orderId === 'string' && canAccessOrder(orderId, token);
    if (ok) await socket.join(`order:${orderId}`);
    return { ok };
  }

  /**
   * Canais de funcionários: { scope: 'staff' | 'admin', token, cinemaId? }.
   * O token de acesso decide o cinema; só o administrador escolhe outro (ou "all").
   */
  @SubscribeMessage('cinema.join')
  async joinCinema(@ConnectedSocket() socket: Socket, @MessageBody() body: { scope?: unknown; token?: unknown; cinemaId?: unknown }) {
    const user = typeof body?.token === 'string' ? await verifyAccess(body.token) : null;
    if (!user) return { ok: false };
    const scope = body.scope === 'admin' ? 'admin' : 'staff';
    const expected = scope === 'admin' ? 'backoffice' : 'staff';
    if (user.audience !== expected) return { ok: false };
    const cinemaId = user.role === 'ADMIN' && typeof body.cinemaId === 'string' ? body.cinemaId : user.cinemaId ?? (user.role === 'ADMIN' ? 'all' : null);
    if (!cinemaId) return { ok: false };
    await socket.join(`${scope}:${cinemaId}`);
    return { ok: true, room: `${scope}:${cinemaId}` };
  }

  async onModuleDestroy() {
    await this.subscriber.quit();
  }
}
