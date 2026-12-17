import {
  applyDecorators,
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  HttpStatus,
  Injectable,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiBearerAuth } from '@nestjs/swagger';
import type { Role } from '@prisma/client';
import type { Request } from 'express';
import { BusinessError } from '../common/errors.js';
import type { Audience, Principal } from './principal.js';
import { verifyAccess } from './tokens.js';

const ROLES = 'auth:roles';
const AUDIENCE = 'auth:audience';
const OPTIONAL = 'auth:optional';

export const unauthorized = () =>
  new BusinessError('UNAUTHORIZED', 'A sessão terminou. Entra de novo.', HttpStatus.UNAUTHORIZED);
export const forbidden = (message = 'Não tens permissão para esta acção.') =>
  new BusinessError('FORBIDDEN', message, HttpStatus.FORBIDDEN);

type AuthedRequest = Request & { principal?: Principal };

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  async canActivate(ctx: ExecutionContext) {
    const targets = [ctx.getHandler(), ctx.getClass()];
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES, targets);
    const audience = this.reflector.getAllAndOverride<Audience[] | undefined>(AUDIENCE, targets);
    const optional = this.reflector.getAllAndOverride<boolean | undefined>(OPTIONAL, targets);
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();

    const header = req.headers.authorization;
    const principal = header?.startsWith('Bearer ') ? await verifyAccess(header.slice(7)) : null;
    if (!principal) {
      if (optional) return true;
      throw unauthorized();
    }
    if (audience?.length && !audience.includes(principal.audience)) throw forbidden();
    if (roles?.length && !roles.includes(principal.role)) throw forbidden();
    req.principal = principal;
    return true;
  }
}

/**
 * Exige sessão iniciada. Sem perfis, qualquer utilizador autenticado serve.
 * Ex.: `@Auth({ roles: ['MANAGER', 'ADMIN'], audience: ['backoffice'] })`.
 */
export const Auth = (opts: { roles?: readonly Role[]; audience?: readonly Audience[]; optional?: boolean } = {}) =>
  applyDecorators(
    SetMetadata(ROLES, opts.roles ?? []),
    SetMetadata(AUDIENCE, opts.audience ?? []),
    SetMetadata(OPTIONAL, opts.optional ?? false),
    UseGuards(AuthGuard),
    ApiBearerAuth(),
  );

/** O utilizador autenticado (undefined só em rotas com `optional`). */
export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AuthedRequest>().principal,
);

/**
 * Gestores, bilheteira e funcionários só trabalham no seu cinema (cap. 9.4).
 * Devolve o cinema a usar nas consultas: o pedido, ou o do utilizador; null = todos (administrador).
 */
export function cinemaScope(user: Principal, requested?: string | null): string | null {
  if (user.role === 'ADMIN') return requested || null;
  if (!user.cinemaId) throw forbidden('Esta conta não está associada a um cinema.');
  if (requested && requested !== user.cinemaId) throw forbidden('Só podes gerir o teu cinema.');
  return user.cinemaId;
}

export function assertCinema(user: Principal, cinemaId: string) {
  cinemaScope(user, cinemaId);
}
