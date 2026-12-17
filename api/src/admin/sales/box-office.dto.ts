import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { normalizePhone, SnackDto, TicketDto } from '../../orders/orders.dto.js';

export class BoxOfficeHoldDto {
  @IsString() sessionId: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200) // RN-12 não se aplica à bilheteira
  @ArrayUnique()
  @IsString({ each: true })
  seatIds: string[];

  /** RN-14: o funcionário pode vender deixando um lugar isolado, se o cliente insistir. */
  @IsOptional() @IsBoolean() allowGap?: boolean;
}

export class BoxOfficeQuoteDto {
  @IsString() holdId: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => TicketDto)
  tickets: TicketDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => SnackDto)
  snacks?: SnackDto[];
}

const empty = ({ value }: { value: unknown }) => (typeof value === 'string' && value.trim() === '' ? undefined : value);

/** Cap. 10.4: na bilheteira paga-se em dinheiro ou no TPA. */
export const BOX_OFFICE_METHODS = ['CASH', 'TPA'] as const;

class PaymentFields {
  @IsIn(BOX_OFFICE_METHODS) method: (typeof BOX_OFFICE_METHODS)[number];

  /** Dinheiro entregue pelo cliente, para calcular o troco. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) cashReceived?: number;

  /** RN-37: NIF opcional na factura-recibo. */
  @IsOptional()
  @Transform(empty)
  @Matches(/^[0-9A-Z]{9,14}$/, { message: 'NIF inválido.' })
  nif?: string;
}

export class BoxOfficeSaleDto extends BoxOfficeQuoteDto {
  @IsIn(BOX_OFFICE_METHODS) method: (typeof BOX_OFFICE_METHODS)[number];
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) cashReceived?: number;
  @IsOptional()
  @Transform(empty)
  @Matches(/^[0-9A-Z]{9,14}$/, { message: 'NIF inválido.' })
  nif?: string;

  /** Opcionais ao balcão: servem para enviar o bilhete e juntar a compra à conta ZAP Fã. */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() || undefined : value))
  @IsEmail()
  @MaxLength(200)
  email?: string;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' && value.trim() === '' ? undefined : normalizePhone(value)))
  @Matches(/^\+2449\d{8}$/, { message: 'Telemóvel angolano inválido.' })
  phone?: string;
}

export class PayReservationDto extends PaymentFields {}
