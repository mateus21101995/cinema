import { Role } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, IsEnum, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { normalizePhone } from '../../orders/orders.dto.js';
import { PageQuery, trimmed } from './common.js';

const blank = ({ value }: { value: unknown }) => (value === '' ? undefined : value);
const email = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value);
const phone = ({ value }: { value: unknown }) => (typeof value === 'string' && value.trim() === '' ? undefined : normalizePhone(value));

export class CustomerQuery extends PageQuery {
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @Transform(blank) @IsIn(['blocked', 'active']) state?: 'blocked' | 'active';
}

export class BlockDto {
  @Transform(trimmed) @IsString() @MinLength(3, { message: 'Indica o motivo.' }) @MaxLength(500) reason: string;
}

/** Perfis de funcionário (cap. 1.3). */
export const STAFF_ROLES_ALL = ['STAFF_DOOR', 'STAFF_BAR', 'BOX_OFFICE', 'MANAGER', 'ADMIN'] as const;
/** O gestor só gere estes perfis, e só no seu cinema. */
export const MANAGER_MANAGES: Role[] = ['STAFF_DOOR', 'STAFF_BAR', 'BOX_OFFICE'];

const PIN = /^\d{6}$/;

export class UserQuery extends PageQuery {
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @Transform(blank) @IsIn(STAFF_ROLES_ALL) role?: Role;
  @IsOptional() @Transform(blank) @IsString() cinemaId?: string;
  @IsOptional() @Transform(blank) @IsIn(['active', 'inactive']) state?: 'active' | 'inactive';
}

export class CreateUserDto {
  @Transform(trimmed) @IsString() @MinLength(2) @MaxLength(100) name: string;
  @Transform(email) @IsEmail() @MaxLength(200) email: string;
  @IsOptional() @Transform(phone) @Matches(/^\+2449\d{8}$/, { message: 'Telemóvel angolano inválido.' }) phone?: string;
  @IsIn(STAFF_ROLES_ALL) role: Role;
  @IsOptional() @Transform(blank) @IsString() cinemaId?: string;
  @IsOptional() @Transform(blank) @Matches(PIN, { message: 'O PIN tem 6 dígitos.' }) pin?: string;
  @IsOptional() @Transform(blank) @IsString() @MinLength(10, { message: 'A palavra-passe tem pelo menos 10 caracteres.' }) @MaxLength(200) password?: string;
}

export class UpdateUserDto {
  @IsOptional() @Transform(trimmed) @IsString() @MinLength(2) @MaxLength(100) name?: string;
  @IsOptional() @Transform(phone) @Matches(/^\+2449\d{8}$/, { message: 'Telemóvel angolano inválido.' }) phone?: string;
  @IsOptional() @IsEnum(Role) @IsIn(STAFF_ROLES_ALL) role?: Role;
  @IsOptional() @Transform(blank) @IsString() cinemaId?: string;
  @IsOptional() @Transform(blank) @IsString() @MinLength(10, { message: 'A palavra-passe tem pelo menos 10 caracteres.' }) @MaxLength(200) password?: string;
}

export class PinDto {
  @Matches(PIN, { message: 'O PIN tem 6 dígitos.' }) pin: string;
}

export class ActiveDto {
  @IsBoolean() active: boolean;
}
