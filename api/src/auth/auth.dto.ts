import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsOptional, IsString, Length, Matches, MaxLength, MinLength } from 'class-validator';
import { normalizePhone } from '../orders/orders.dto.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const lower = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value);
/** Aceita "923 456 789", "00244..."; guarda "+2449XXXXXXXX", como nos pedidos (RN-80). */
export const angolanPhone = ({ value }: { value: unknown }) => normalizePhone(value);
export const PHONE = /^\+2449\d{8}$/;

export class EmailDto {
  @Transform(lower) @IsEmail() @MaxLength(200) email: string;
}

export class RegisterDto extends EmailDto {
  @Transform(trim) @IsString() @Length(2, 100) name: string;
  @Transform(angolanPhone) @Matches(PHONE, { message: 'Telemóvel angolano inválido.' }) phone: string;
  @IsString() @MinLength(8) @MaxLength(200) password: string;
  @Matches(/^\d{6}$/) code: string;
}

export class LoginDto extends EmailDto {
  @IsString() @MaxLength(200) password: string;
}

export class SmsCodeRequestDto {
  @Transform(angolanPhone) @Matches(PHONE) phone: string;
}

export class SmsCodeLoginDto extends SmsCodeRequestDto {
  @Matches(/^\d{6}$/) code: string;
}

export class StaffLoginDto extends EmailDto {
  @Matches(/^\d{6}$/, { message: 'O PIN tem 6 dígitos.' }) pin: string;
  @Transform(trim) @IsString() @Length(2, 60) post: string;
  @IsOptional() @IsString() roomId?: string;
  @IsOptional() @IsString() cinemaId?: string;
}

export class AudienceQuery {
  @IsIn(['customer', 'backoffice', 'staff']) audience: 'customer' | 'backoffice' | 'staff';
  /** "body" só para a app móvel de clientes (refresh token na resposta em vez de cookie). */
  @IsOptional() @IsIn(['cookie', 'body']) transport?: 'cookie' | 'body';
}

export class TransportQuery {
  @IsOptional() @IsIn(['cookie', 'body']) transport?: 'cookie' | 'body';
}

export class RefreshBodyDto {
  @IsOptional() @IsString() @MaxLength(200) refreshToken?: string;
}
