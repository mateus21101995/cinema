import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { notFound } from '../common/errors.js';
import { canAccessOrder } from '../tickets/ticket-token.js';

/** Exige o token do pedido (cabeçalho X-Order-Token) nas rotas /orders/:id/... */
@Injectable()
export class OrderAccessGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request>();
    if (!canAccessOrder(String(req.params.id), req.headers['x-order-token'])) throw notFound('Pedido');
    return true;
  }
}
