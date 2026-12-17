import { Body, Controller, Delete, Get, HttpCode, Injectable, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiTags, PartialType } from '@nestjs/swagger';
import type { Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { AuditService } from '../../audit/audit.service.js';
import { Auth, CurrentUser } from '../../auth/auth.guard.js';
import type { Principal } from '../../auth/principal.js';
import { notFound } from '../../common/errors.js';
import { fromLuanda } from '../../common/luanda.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { ADMIN_ONLY, BACKOFFICE, conflict, PageQuery, page, paging, PROGRAMMING, slugify, ToBool, Trim } from './common.js';

/** Carrossel da página inicial: até 5 filmes (cap. 3.1). */
export const MAX_FEATURED = 5;
export const AGE_RATINGS = [0, 6, 12, 14, 16, 18];
const URL = /^(https?:\/\/|\/)\S+$/;

/** "AAAA-MM-DD" é meia-noite em Luanda; uma data ISO completa fica como está. */
export const toDate = (value: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? fromLuanda(value) : new Date(value));

export class MovieDto {
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  title: string;

  /** Gerado a partir do título se vier vazio. */
  @IsOptional()
  @Trim()
  @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/, { message: 'slug: só letras minúsculas, números e hífenes' })
  @MaxLength(80)
  slug?: string;

  @Trim()
  @IsString()
  @MaxLength(4000)
  synopsis: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(600)
  durationMin: number;

  @Type(() => Number)
  @IsIn(AGE_RATINGS)
  ageRating: number;

  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  genres: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(40)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  cast?: string[];

  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  language: string;

  @Trim()
  @Matches(URL, { message: 'posterUrl: endereço inválido' })
  @MaxLength(500)
  posterUrl: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== '')
  @Matches(URL, { message: 'backdropUrl: endereço inválido' })
  @MaxLength(500)
  backdropUrl?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== '')
  @Matches(/^https?:\/\/\S+$/, { message: 'trailerUrl: endereço inválido' })
  @MaxLength(500)
  trailerUrl?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsNumber()
  @Min(0)
  @Max(5)
  rating?: number | null;

  @IsDateString()
  releaseDate: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== '')
  @IsDateString()
  showUntil?: string | null;

  @IsOptional()
  @IsBoolean()
  featured?: boolean;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdateMovieDto extends PartialType(MovieDto) {}

export class MoviesQuery extends PageQuery {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  q?: string;

  @IsOptional()
  @ToBool()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @ToBool()
  @IsBoolean()
  featured?: boolean;
}

@Injectable()
export class AdminMoviesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(q: MoviesQuery) {
    const p = paging(q);
    const where: Prisma.MovieWhereInput = {
      active: q.active,
      featured: q.featured,
      ...(q.q && {
        OR: [
          { title: { contains: q.q, mode: 'insensitive' } },
          { slug: { contains: q.q.toLowerCase() } },
          { genres: { has: q.q } },
        ],
      }),
    };
    const [items, total, featured] = await Promise.all([
      this.prisma.movie.findMany({
        where,
        orderBy: [{ releaseDate: 'desc' }, { title: 'asc' }],
        skip: p.skip,
        take: p.take,
        include: { _count: { select: { sessions: { where: { status: { in: ['DRAFT', 'PUBLISHED', 'SOLD_OUT'] }, startsAt: { gt: new Date() } } } } } },
      }),
      this.prisma.movie.count({ where }),
      this.prisma.movie.count({ where: { featured: true, active: true } }),
    ]);
    return {
      ...page(
        items.map(({ _count, ...m }) => ({ ...m, upcomingSessions: _count.sessions })),
        total,
        p,
      ),
      featuredCount: featured,
      maxFeatured: MAX_FEATURED,
    };
  }

  async get(id: string) {
    const movie = await this.prisma.movie.findUnique({ where: { id } });
    if (!movie) throw notFound('Filme');
    return movie;
  }

  async create(dto: MovieDto, actor: Principal) {
    const data = await this.data(dto, null);
    const movie = await this.prisma.$transaction(async (tx) => {
      const created = await tx.movie.create({ data: data as Prisma.MovieCreateInput });
      await this.audit.log(actor, { action: 'movie.create', entity: 'Movie', entityId: created.id, after: created }, tx);
      return created;
    });
    return movie;
  }

  async update(id: string, dto: UpdateMovieDto, actor: Principal) {
    const before = await this.get(id);
    const data = await this.data(dto, before);
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.movie.update({ where: { id }, data });
      await this.audit.log(actor, { action: 'movie.update', entity: 'Movie', entityId: id, before, after }, tx);
      return after;
    });
  }

  /** Só se apaga um filme sem sessões; com histórico, desactiva-se (deixa de aparecer no site). */
  async remove(id: string, actor: Principal) {
    const before = await this.get(id);
    const sessions = await this.prisma.session.count({ where: { movieId: id } });
    if (sessions) {
      throw conflict('MOVIE_HAS_SESSIONS', `Este filme tem ${sessions} sessões. Para o tirar do site, desactiva-o em vez de o apagar.`);
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.comingSoonAlert.deleteMany({ where: { movieId: id } });
      await tx.movie.delete({ where: { id } });
      await this.audit.log(actor, { action: 'movie.delete', entity: 'Movie', entityId: id, before }, tx);
    });
  }

  private async data(dto: UpdateMovieDto, before: { id: string; slug: string; featured: boolean; active: boolean; releaseDate: Date; showUntil: Date | null } | null) {
    const data: Prisma.MovieUpdateInput = {};
    if (dto.title !== undefined) data.title = dto.title;
    if (dto.synopsis !== undefined) data.synopsis = dto.synopsis;
    if (dto.durationMin !== undefined) data.durationMin = dto.durationMin;
    if (dto.ageRating !== undefined) data.ageRating = dto.ageRating;
    if (dto.genres !== undefined) data.genres = clean(dto.genres);
    if (dto.cast !== undefined) data.cast = clean(dto.cast);
    if (dto.language !== undefined) data.language = dto.language;
    if (dto.posterUrl !== undefined) data.posterUrl = dto.posterUrl;
    if (dto.backdropUrl !== undefined) data.backdropUrl = dto.backdropUrl || null;
    if (dto.trailerUrl !== undefined) data.trailerUrl = dto.trailerUrl || null;
    if (dto.rating !== undefined) data.rating = dto.rating;
    if (dto.releaseDate !== undefined) data.releaseDate = toDate(dto.releaseDate);
    if (dto.showUntil !== undefined) data.showUntil = dto.showUntil ? toDate(dto.showUntil) : null;
    if (dto.featured !== undefined) data.featured = dto.featured;
    if (dto.active !== undefined) data.active = dto.active;

    if (!before) {
      data.cast ??= [];
      data.featured ??= false;
      data.active ??= true;
    }
    const release = (data.releaseDate as Date | undefined) ?? before?.releaseDate;
    const until = data.showUntil === undefined ? before?.showUntil : (data.showUntil as Date | null);
    if (release && until && until < release) {
      throw conflict('INVALID_DATES', 'O fim de exibição tem de ser depois da estreia.');
    }

    const slug = dto.slug || (!before && dto.title ? slugify(dto.title) : undefined);
    if (slug !== undefined && slug !== before?.slug) {
      if (!slug) throw conflict('SLUG_REQUIRED', 'Indica um endereço (slug) para o filme.');
      const taken = await this.prisma.movie.findUnique({ where: { slug } });
      if (taken && taken.id !== before?.id) {
        throw conflict('SLUG_TAKEN', `Já existe um filme com o endereço "${slug}". Escolhe outro.`, { slug });
      }
      data.slug = slug;
    }

    // Destaque: máximo de 5 filmes activos no carrossel.
    const featured = (data.featured as boolean | undefined) ?? before?.featured ?? false;
    const active = (data.active as boolean | undefined) ?? before?.active ?? true;
    if (featured && active && !(before?.featured && before.active)) {
      const count = await this.prisma.movie.count({ where: { featured: true, active: true, id: before ? { not: before.id } : undefined } });
      if (count >= MAX_FEATURED) {
        throw conflict('FEATURED_LIMIT', `O destaque já tem ${MAX_FEATURED} filmes. Tira um do destaque antes de juntar outro.`);
      }
    }
    return data;
  }
}

const clean = (list: string[]) => [...new Set(list.map((s) => s.trim()).filter(Boolean))];

@ApiTags('Backoffice: filmes')
@Controller('admin/movies')
export class AdminMoviesController {
  constructor(private readonly movies: AdminMoviesService) {}

  @Get()
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  list(@Query() q: MoviesQuery) {
    return this.movies.list(q);
  }

  @Get(':id')
  @Auth({ audience: BACKOFFICE, roles: PROGRAMMING })
  get(@Param('id') id: string) {
    return this.movies.get(id);
  }

  @Post()
  @Auth({ audience: BACKOFFICE, roles: ADMIN_ONLY })
  create(@Body() dto: MovieDto, @CurrentUser() user: Principal) {
    return this.movies.create(dto, user);
  }

  @Patch(':id')
  @Auth({ audience: BACKOFFICE, roles: ADMIN_ONLY })
  update(@Param('id') id: string, @Body() dto: UpdateMovieDto, @CurrentUser() user: Principal) {
    return this.movies.update(id, dto, user);
  }

  @Delete(':id')
  @HttpCode(204)
  @Auth({ audience: BACKOFFICE, roles: ADMIN_ONLY })
  remove(@Param('id') id: string, @CurrentUser() user: Principal) {
    return this.movies.remove(id, user);
  }
}
