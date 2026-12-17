import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Auth, CurrentUser } from '../../auth/auth.guard.js';
import type { Principal } from '../../auth/principal.js';
import { RateLimit } from '../../common/rate-limit.js';
import { MANAGERS } from './common.js';
import { ActiveDto, BlockDto, CreateUserDto, CustomerQuery, PinDto, UpdateUserDto, UserQuery } from './people.dto.js';
import { PeopleService } from './people.service.js';

/** Clientes / ZAP Fã: lista, histórico, pontos, crédito, bloqueio. */
@ApiTags('Backoffice: clientes')
@Controller('admin/customers')
@Auth({ audience: ['backoffice'], roles: MANAGERS })
export class AdminCustomersController {
  constructor(private readonly people: PeopleService) {}

  @Get()
  list(@CurrentUser() user: Principal, @Query() q: CustomerQuery) {
    return this.people.customers(user, q);
  }

  @Get(':id')
  detail(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.people.customer(user, id);
  }

  @Post(':id/block')
  @HttpCode(200)
  block(@CurrentUser() user: Principal, @Param('id') id: string, @Body() dto: BlockDto) {
    return this.people.setBlocked(user, id, true, dto);
  }

  @Post(':id/unblock')
  @HttpCode(200)
  unblock(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.people.setBlocked(user, id, false);
  }
}

/** Funcionários: perfis, cinema, PIN, palavra-passe, registo de actividade. */
@ApiTags('Backoffice: funcionários')
@Controller('admin/users')
@Auth({ audience: ['backoffice'], roles: MANAGERS })
export class AdminUsersController {
  constructor(private readonly people: PeopleService) {}

  @Get()
  list(@CurrentUser() user: Principal, @Query() q: UserQuery) {
    return this.people.users(user, q);
  }

  @Get(':id')
  detail(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.people.userDetail(user, id);
  }

  @Post()
  @RateLimit(30)
  create(@CurrentUser() user: Principal, @Body() dto: CreateUserDto) {
    return this.people.createUser(user, dto);
  }

  @Patch(':id')
  update(@CurrentUser() user: Principal, @Param('id') id: string, @Body() dto: UpdateUserDto) {
    return this.people.updateUser(user, id, dto);
  }

  @Post(':id/pin')
  @HttpCode(200)
  @RateLimit(30)
  pin(@CurrentUser() user: Principal, @Param('id') id: string, @Body() dto: PinDto) {
    return this.people.resetPin(user, id, dto.pin);
  }

  @Post(':id/active')
  @HttpCode(200)
  active(@CurrentUser() user: Principal, @Param('id') id: string, @Body() dto: ActiveDto) {
    return this.people.setActive(user, id, dto.active);
  }

  @Post(':id/unlock')
  @HttpCode(200)
  unlock(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.people.unlock(user, id);
  }
}
