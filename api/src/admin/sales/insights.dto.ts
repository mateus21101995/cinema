import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PeriodQuery } from './common.js';

const blank = ({ value }: { value: unknown }) => (value === '' ? undefined : value);

export const GROUPS = ['day', 'movie', 'session', 'room', 'method', 'channel'] as const;
export const FORMATS = ['json', 'csv', 'pdf'] as const;

export class ReportQuery extends PeriodQuery {
  @IsOptional() @Transform(blank) @IsIn(GROUPS) groupBy?: (typeof GROUPS)[number];
  @IsOptional() @Transform(blank) @IsIn(FORMATS) format?: (typeof FORMATS)[number];
}

export class AuditQuery extends PeriodQuery {
  @IsOptional() @Transform(blank) @IsString() actorId?: string;
  @IsOptional() @Transform(blank) @IsString() @MaxLength(60) entity?: string;
  @IsOptional() @Transform(blank) @IsString() @MaxLength(60) entityId?: string;
  @IsOptional() @Transform(blank) @IsString() @MaxLength(60) action?: string;
}
