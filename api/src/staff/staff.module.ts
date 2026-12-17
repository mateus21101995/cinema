import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { CoreModule } from '../core.module.js';
import { OfflineService } from './offline.service.js';
import { StaffController } from './staff.controller.js';
import { StaffService } from './staff.service.js';

/** Painel de validação /staff (cap. 11). */
@Module({ imports: [CoreModule, AuthModule], controllers: [StaffController], providers: [StaffService, OfflineService] })
export class StaffModule {}
