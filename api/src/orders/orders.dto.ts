import { Transform, Type } from 'class-transformer';
import { TicketType } from '@prisma/client';
import { ArrayMaxSize, ArrayMinSize, Equals, IsArray, IsBoolean, IsEmail, IsEnum, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';

export class TicketDto {
  @IsString()
  seatId: string;

  @IsEnum(TicketType)
  type: TicketType;
}

export class SnackDto {
  @IsString()
  snackId: string;

  @IsInt()
  @Min(1)
  @Max(20)
  quantity: number;
}

export class QuoteDto {
  @IsString()
  holdId: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => TicketDto)
  tickets: TicketDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => SnackDto)
  snacks?: SnackDto[];

  @IsOptional()
  @IsString()
  @MaxLength(40)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  promoCode?: string;

  /** RN-71: pontos ZAP Fã a usar (blocos de 100). Só com sessão de cliente iniciada. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  points?: number;

  /** Usar o crédito da conta (RN-41, RN-42). Só com sessão de cliente iniciada. */
  @IsOptional()
  @IsBoolean()
  useCredit?: boolean;
}

/** RN-80: telemóvel angolano, guardado sempre como +2449XXXXXXXX. */
export const normalizePhone = (value: unknown) => {
  if (typeof value !== 'string') return value;
  const digits = value.replace(/[\s()-]/g, '').replace(/^(\+|00)?244(?=\d{9}$)/, '');
  return /^9\d{8}$/.test(digits) ? `+244${digits}` : value;
};

export class CreateOrderDto extends QuoteDto {
  @IsEmail()
  @MaxLength(200)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  email: string;

  @Matches(/^\+2449\d{8}$/, { message: 'phone tem de ser um telemóvel angolano' })
  @Transform(({ value }) => normalizePhone(value))
  phone: string;

  /** Cap. 3.2, passo 4: aceitação dos termos e condições. */
  @Equals(true, { message: 'Tens de aceitar os termos e condições.' })
  acceptTerms: boolean;

  /** RN-37: NIF para a factura-recibo, opcional. */
  @IsOptional()
  @Matches(/^[0-9A-Z]{9,14}$/, { message: 'NIF inválido.' })
  @Transform(({ value }) => (typeof value === 'string' ? value.replace(/\s/g, '').toUpperCase() || undefined : value))
  nif?: string;
}
