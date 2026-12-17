import { Module } from '@nestjs/common';
import { AdminCatalogModule } from './catalog/admin-catalog.module.js';
import { AdminSalesModule } from './sales/admin-sales.module.js';

/** Backoffice (/admin): programação e configuração (catalog) e operação e vendas (sales). */
@Module({ imports: [AdminCatalogModule, AdminSalesModule] })
export class AdminModule {}
