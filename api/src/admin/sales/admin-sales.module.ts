import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module.js';
import { CoreModule } from '../../core.module.js';
import { BoxOfficeController } from './box-office.controller.js';
import { BoxOfficeService } from './box-office.service.js';
import { AdminInsightsController } from './insights.controller.js';
import { InsightsService } from './insights.service.js';
import { AdminOrdersController, AdminRefundsController } from './orders.controller.js';
import { AdminOrdersService } from './orders.service.js';
import { AdminCustomersController, AdminUsersController } from './people.controller.js';
import { PeopleService } from './people.service.js';

/**
 * Backoffice, operação e vendas (cap. 3.5): painel, bilheteira, vendas e bilhetes, reembolsos,
 * clientes/ZAP Fã, funcionários, relatórios e auditoria.
 */
@Module({
  imports: [CoreModule, AuthModule],
  controllers: [
    AdminInsightsController,
    BoxOfficeController,
    AdminOrdersController,
    AdminRefundsController,
    AdminCustomersController,
    AdminUsersController,
  ],
  providers: [BoxOfficeService, AdminOrdersService, PeopleService, InsightsService],
})
export class AdminSalesModule {}
