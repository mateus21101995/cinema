import { Module } from '@nestjs/common';
import { CoreModule } from '../core.module.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';

@Module({ imports: [CoreModule], controllers: [AuthController], providers: [AuthService], exports: [AuthService] })
export class AuthModule {}
