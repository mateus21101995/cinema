import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Format } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEmail, IsEnum, IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { RateLimit } from '../common/rate-limit.js';
import { CatalogService } from './catalog.service.js';

export class SessionsQuery {
  /** Slug do filme */
  @IsOptional()
  @IsString()
  movie?: string;

  /** Id do cinema */
  @IsOptional()
  @IsString()
  cinema?: string;

  /** Dia em Luanda, AAAA-MM-DD */
  @IsOptional()
  @Matches(/^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/)
  date?: string;

  @IsOptional()
  @IsEnum(Format)
  format?: Format;
}

export class MoviesQuery extends SessionsQuery {
  @IsOptional()
  @IsIn(['now', 'soon'])
  status?: 'now' | 'soon';

  @IsOptional()
  @IsString()
  @MaxLength(80)
  q?: string;
}

/** Botão "Avisar-me" dos filmes brevemente (cap. 3.1). */
export class ComingSoonAlertDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail()
  @MaxLength(200)
  email: string;
}

@ApiTags('Programação')
@Controller()
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('movies')
  movies(@Query() query: MoviesQuery) {
    return this.catalog.movies({ ...query, status: query.status ?? 'now' });
  }

  @Get('movies/:slug')
  movie(@Param('slug') slug: string) {
    return this.catalog.movie(slug);
  }

  /** O worker envia o email quando houver sessões à venda (MailService.sendComingSoon). */
  @Post('movies/:id/alerts')
  @HttpCode(200)
  @RateLimit(5)
  alert(@Param('id') id: string, @Body() dto: ComingSoonAlertDto) {
    return this.catalog.comingSoonAlert(id, dto.email);
  }

  @Get('cinemas')
  cinemas() {
    return this.catalog.cinemas();
  }

  @Get('offers/weekday')
  async weekdayOffer() {
    return { offer: await this.catalog.weekdayOffer() };
  }

  @Get('sessions')
  sessions(@Query() query: SessionsQuery) {
    return this.catalog.sessions(query);
  }
}
