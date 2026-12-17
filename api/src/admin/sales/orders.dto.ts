import { Channel, OrderStatus, RefundDestination, RefundStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsInt, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator';
import { PeriodQuery, trimmed } from './common.js';

const blank = ({ value }: { value: unknown }) => (value === '' ? undefined : value);

export class OrderSearchQuery extends PeriodQuery {
  /** Código, email ou telemóvel. */
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @Transform(blank) @IsEnum(OrderStatus) status?: OrderStatus;
  @IsOptional() @Transform(blank) @IsEnum(Channel) channel?: Channel;
}

export class StaffRefundDto {
  /** RN-46: motivo escrito obrigatório. */
  @Transform(trimmed) @IsString() @MinLength(3, { message: 'Indica o motivo.' }) @MaxLength(500) reason: string;
  /** Sem valor: reembolso total. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) amount?: number;
  @IsOptional() @IsEnum(RefundDestination) destination?: RefundDestination;
}

export class RefundListQuery extends PeriodQuery {
  @IsOptional() @Transform(blank) @IsEnum(RefundStatus) status?: RefundStatus;
}

export class RefundDecisionDto {
  @IsBoolean() approve: boolean;
  @IsOptional() @Transform(trimmed) @IsString() @MaxLength(500) note?: string;
}
