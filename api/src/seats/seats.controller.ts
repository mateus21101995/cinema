import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsOptional, IsString } from 'class-validator';
import { DeviceId } from '../common/device.js';
import { RateLimit } from '../common/rate-limit.js';
import { SeatsService } from './seats.service.js';

export class CreateHoldDto {
  @IsString()
  sessionId: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsString({ each: true })
  seatIds: string[];

  /** O cliente declara precisar de lugar de mobilidade reduzida (RN-18). */
  @IsOptional()
  @IsBoolean()
  accessibleNeed?: boolean;
}

@ApiTags('Lugares')
@Controller()
export class SeatsController {
  constructor(private readonly seats: SeatsService) {}

  @Get('sessions/:id/seats')
  seatMap(@Param('id') id: string, @DeviceId() device: string) {
    return this.seats.seatMap(id, device);
  }

  @Post('holds')
  @RateLimit(60)
  create(@Body() dto: CreateHoldDto, @DeviceId() device: string) {
    return this.seats.createHold(dto.sessionId, dto.seatIds, device, dto.accessibleNeed ?? false);
  }

  @Delete('holds/:id')
  @HttpCode(204)
  async release(@Param('id') id: string, @DeviceId() device: string) {
    await this.seats.releaseHold(id, device);
  }
}
