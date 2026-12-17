import { Transform, Type } from 'class-transformer';
import { ScanKind, ScanResult } from '@prisma/client';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** O QR lido pela câmara ou pelo leitor (token) ou o código escrito à mão (code). */
export class ScanDto {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(600) token?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(30) code?: string;
  /** Porta (entrada na sala) ou bar. O Bar lê sempre em modo BAR e o Porteiro em modo DOOR. */
  @IsOptional() @IsEnum(ScanKind) kind?: ScanKind;
}

export class AdmissionDto {
  @IsString() @MaxLength(40) orderId: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @IsString({ each: true }) itemIds: string[];
}

export class DeliverSnacksDto {
  @IsString() @MaxLength(40) orderId: string;
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(30) @IsString({ each: true }) snackIds?: string[];
}

export class SessionsTodayQuery {
  /** Por omissão, um posto ligado a uma sala só vê as sessões dessa sala. */
  @IsOptional() @Transform(({ value }) => value === 'true' || value === '1' || value === true) @IsBoolean() all?: boolean;
}

export class ChangePostDto {
  @Transform(trim) @IsString() @Length(2, 60) post: string;
  @IsOptional() @IsString() @MaxLength(40) roomId?: string | null;
}

/** Uma leitura feita sem internet (RN-58). */
export class OfflineScanDto {
  /** Gerado no dispositivo; repetir a sincronização não duplica nada. */
  @IsUUID() clientId: string;
  @IsEnum(ScanKind) kind: ScanKind;
  @IsEnum(ScanResult) result: ScanResult;
  @IsDateString() scannedAt: string;
  @IsOptional() @IsString() @MaxLength(40) orderId?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) itemIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) snackIds?: string[];
}

export class OfflineSyncDto {
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => OfflineScanDto) scans: OfflineScanDto[];
}

export class ConflictsQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(90) days?: number;
}
