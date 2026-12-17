import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { CoreModule } from '../core.module.js';
import { AccountController } from './account.controller.js';
import { AccountService } from './account.service.js';
import { ExchangeService } from './exchange.service.js';

/** Conta do cliente: "Os meus bilhetes", trocas, cancelamentos, ZAP Fã e dados pessoais (cap. 3.3, 9.2). */
@Module({ imports: [CoreModule, AuthModule], controllers: [AccountController], providers: [AccountService, ExchangeService] })
export class AccountModule {}
