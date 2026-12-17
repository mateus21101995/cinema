import {
  applyDecorators,
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Injectable,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { RedisService } from '../infra/redis.service.js';
import { BusinessError } from './errors.js';

const KEY = 'rate-limit';

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly redis: RedisService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const perMinute = this.reflector.get<number>(KEY, ctx.getHandler());
    const { ip } = ctx.switchToHttp().getRequest<Request>();
    const window = Math.floor(Date.now() / 60_000);
    const key = `rate:${ctx.getClass().name}.${ctx.getHandler().name}:${ip}:${window}`;
    const [[, count]] = (await this.redis.client.multi().incr(key).expire(key, 120).exec())!;
    if ((count as number) > perMinute) {
      throw new BusinessError(
        'RATE_LIMITED',
        'Demasiados pedidos. Espera um minuto e tenta de novo.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }
}

/** Limite de pedidos por IP e por minuto. */
export const RateLimit = (perMinute: number) =>
  applyDecorators(SetMetadata(KEY, perMinute), UseGuards(RateLimitGuard));
