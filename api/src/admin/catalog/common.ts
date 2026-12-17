import { HttpStatus } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { forbidden } from '../../auth/auth.guard.js';
import type { Principal } from '../../auth/principal.js';
import { BusinessError, notFound } from '../../common/errors.js';
import { MINUTE_MS } from '../../common/luanda.js';

/** Quem gere a programação (cap. 1.3): a bilheteira não. */
export const PROGRAMMING = ['MANAGER', 'ADMIN'] as const;
export const ADMIN_ONLY = ['ADMIN'] as const;
export const BACKOFFICE = ['backoffice'] as const;

/** RN-02: 20 minutos de limpeza entre sessões. `endsAt` inclui a limpeza (como no seed). */
export const CLEANING_MIN = 20;
export const sessionEnd = (startsAt: Date, durationMin: number) =>
  new Date(startsAt.getTime() + (durationMin + CLEANING_MIN) * MINUTE_MS);

export class PageQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number;
}

export const paging = (q: PageQuery, fallback = 50) => {
  const pageSize = q.pageSize ?? fallback;
  const page = q.page ?? 1;
  return { skip: (page - 1) * pageSize, take: pageSize, page, pageSize };
};

export const page = <T>(items: T[], total: number, p: { page: number; pageSize: number }) => ({
  items,
  total,
  page: p.page,
  pageSize: p.pageSize,
});

/** "true"/"false" na query string. */
export const ToBool = () =>
  Transform(({ value }) => (value === 'true' || value === true ? true : value === 'false' || value === false ? false : value));

/** Texto: tira espaços nas pontas. */
export const Trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

/**
 * Recurso de um cinema: o gestor só vê o seu. Para não revelar que existe, um recurso
 * de outro cinema responde 404 nas leituras; nas escritas com cinemaId explícito, 403.
 */
export function ownCinemaOr404(user: Principal, cinemaId: string, what: string) {
  if (user.role !== 'ADMIN' && user.cinemaId !== cinemaId) throw notFound(what);
}

export const onlyAdmin = (user: Principal, message: string) => {
  if (user.role !== 'ADMIN') throw forbidden(message);
};

export const conflict = (code: string, message: string, details: Record<string, unknown> = {}) =>
  new BusinessError(code, message, HttpStatus.CONFLICT, details);

export const invalid = (code: string, message: string, details: Record<string, unknown> = {}) =>
  new BusinessError(code, message, HttpStatus.UNPROCESSABLE_ENTITY, details);

/** Minúsculas, sem acentos, só letras, números e hífenes. */
export const slugify = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
