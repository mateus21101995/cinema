import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { angolanPhone, PHONE } from '../auth/auth.dto.js';
import { TicketDto } from '../orders/orders.dto.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class OrdersScopeQuery {
  @IsOptional()
  @IsIn(['upcoming', 'past'])
  scope?: 'upcoming' | 'past';
}

/** Cap. 3.3: dados pessoais e preferências. O email não muda aqui (identifica a conta). */
export class UpdateProfileDto {
  @IsOptional() @Transform(trim) @IsString() @Length(2, 100) name?: string;
  @IsOptional() @Transform(angolanPhone) @Matches(PHONE, { message: 'Telemóvel angolano inválido.' }) phone?: string;
  /** null para retirar o cinema favorito. */
  @IsOptional() @IsString() @MaxLength(40) favoriteCinemaId?: string | null;
  @IsOptional() @IsBoolean() notifyEmail?: boolean;
  @IsOptional() @IsBoolean() notifySms?: boolean;
}

export class ChangePasswordDto {
  @IsString() @MaxLength(200) current: string;
  @IsString() @MinLength(8) @MaxLength(200) password: string;
}

/** RN-82: confirmar com a palavra-passe. */
export class DeleteAccountDto {
  @IsString() @MaxLength(200) password: string;
}

export class CancelOrderDto {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) reason?: string;
}

export class ExchangeQuoteDto {
  /** Reserva dos lugares novos (POST /holds, no mesmo dispositivo). */
  @IsString() holdId: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => TicketDto)
  tickets: TicketDto[];
}

export class ExchangeDto extends ExchangeQuoteDto {
  /** Como pagar a diferença, se a nova sessão for mais cara (RN-41). */
  @IsOptional()
  @IsIn(['CREDIT', 'MULTICAIXA_EXPRESS', 'MULTICAIXA_REFERENCE'])
  payWith?: 'CREDIT' | 'MULTICAIXA_EXPRESS' | 'MULTICAIXA_REFERENCE';

  @IsOptional() @Transform(angolanPhone) @Matches(PHONE, { message: 'Telemóvel angolano inválido.' }) phone?: string;
}
