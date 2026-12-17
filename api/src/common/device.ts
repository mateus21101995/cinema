import { randomUUID } from 'node:crypto';
import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request, Response } from 'express';
import { appUrl } from './env.js';

const COOKIE = 'zap_device';
const UUID = /^[0-9a-f-]{36}$/;

/** Identificador aleatório do dispositivo do convidado; criado no primeiro uso (RN-13). */
export const DeviceId = createParamDecorator((_: unknown, ctx: ExecutionContext): string => {
  const req = ctx.switchToHttp().getRequest<Request>();
  const current: unknown = req.cookies?.[COOKIE];
  if (typeof current === 'string' && UUID.test(current)) return current;

  const id = randomUUID();
  ctx.switchToHttp().getResponse<Response>().cookie(COOKIE, id, {
    httpOnly: true,
    sameSite: 'lax',
    secure: appUrl().startsWith('https'),
    maxAge: 365 * 24 * 3600 * 1000,
    path: '/',
  });
  return id;
});
