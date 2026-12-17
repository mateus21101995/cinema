import { Module } from '@nestjs/common';
import { AccountModule } from './account/account.module.js';
import { AdminModule } from './admin/admin.module.js';
import { AuthModule } from './auth/auth.module.js';
import { CatalogController } from './catalog/catalog.controller.js';
import { CatalogService } from './catalog/catalog.service.js';
import { CoreModule } from './core.module.js';
import { HealthController } from './health.controller.js';
import { LegalController } from './legal.controller.js';
import { observeModule } from './observe.js';
import { OrdersController } from './orders/orders.controller.js';
import { PaymentsController } from './payments/payments.controller.js';
import { RealtimeGateway } from './realtime/realtime.gateway.js';
import { SeatsController } from './seats/seats.controller.js';
import { SeatsService } from './seats/seats.service.js';
import { StaffModule } from './staff/staff.module.js';

@Module({
  imports: [observeModule('api'), CoreModule, AuthModule, StaffModule, AdminModule, AccountModule],
  controllers: [HealthController, CatalogController, SeatsController, OrdersController, PaymentsController, LegalController],
  providers: [CatalogService, SeatsService, RealtimeGateway],
})
export class AppModule {}
