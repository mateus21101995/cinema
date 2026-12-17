import type { OrderStatus, Prisma, Role } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsInt, IsOptional, Matches, Max, Min } from 'class-validator';
import { BusinessError } from '../../common/errors.js';
import { DAY_MS, fromLuanda, luandaDay } from '../../common/luanda.js';

/** Cap. 1.3: quem entra em cada área do backoffice. */
export const BACKOFFICE = ['BOX_OFFICE', 'MANAGER', 'ADMIN'] as const satisfies Role[];
export const MANAGERS = ['MANAGER', 'ADMIN'] as const satisfies Role[];

/** Pedidos que contam como vendidos nos indicadores e relatórios (RN-30). */
export const SOLD: OrderStatus[] = ['PAID', 'ISSUED', 'PARTIALLY_REFUNDED'];

/** Pedidos de um cinema (null = todos). */
export const inCinema = (cinemaId: string | null): Prisma.OrderWhereInput =>
  cinemaId ? { session: { room: { cinemaId } } } : {};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class PageQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(5) @Max(200) pageSize?: number;
}

export class PeriodQuery extends PageQuery {
  @IsOptional() @Matches(DAY) from?: string;
  @IsOptional() @Matches(DAY) to?: string;
  @IsOptional() @Transform(({ value }) => (value === '' ? undefined : value)) cinemaId?: string;
}

export const paging = (q: PageQuery, fallback = 25) => {
  const pageSize = q.pageSize ?? fallback;
  const page = q.page ?? 1;
  return { skip: (page - 1) * pageSize, take: pageSize, page, pageSize };
};

/**
 * Período em dias de Luanda, com os dois extremos incluídos. Sem datas: os últimos `days` dias.
 * Devolve também a lista de dias, para as séries.
 */
export function period(from?: string, to?: string, days = 7) {
  const today = luandaDay(new Date());
  const end = to ?? today;
  const start = from ?? luandaDay(new Date(fromLuanda(end).getTime() - (days - 1) * DAY_MS));
  if (start > end) throw new BusinessError('INVALID_PERIOD', 'A data inicial é depois da data final.');
  const gte = fromLuanda(start);
  const lt = new Date(fromLuanda(end).getTime() + DAY_MS);
  const count = Math.round((lt.getTime() - gte.getTime()) / DAY_MS);
  if (count > 366) throw new BusinessError('INVALID_PERIOD', 'Escolhe um período de até um ano.');
  const list = Array.from({ length: count }, (_, i) => luandaDay(new Date(gte.getTime() + i * DAY_MS)));
  return { from: start, to: end, gte, lt, days: list };
}

export const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
