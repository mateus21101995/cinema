import { Module } from '@nestjs/common';
import { CoreModule } from '../../core.module.js';
import { AdminCinemasController, AdminCinemasService, AdminRoomsController } from './cinemas.js';
import { AdminMoviesController, AdminMoviesService } from './movies.js';
import { AdminPricesController, AdminPricesService } from './prices.js';
import { AdminPromotionsController, AdminPromotionsService } from './promotions.js';
import { AdminSessionsController, AdminSessionsService } from './sessions.js';
import { AdminSettingsController, AdminSettingsService } from './settings.js';
import { AdminSnacksController, AdminSnacksService } from './snacks.js';
import { AdminUploadsController } from './uploads.js';

/**
 * Backoffice: programação e configuração (cap. 3.5, 9.4). Filmes, cinemas e salas (com o mapa
 * de lugares), sessões, preços, bar, promoções e configurações. Cada alteração fica na auditoria.
 */
@Module({
  imports: [CoreModule],
  controllers: [
    AdminMoviesController,
    AdminCinemasController,
    AdminRoomsController,
    AdminSessionsController,
    AdminPricesController,
    AdminSnacksController,
    AdminPromotionsController,
    AdminSettingsController,
    AdminUploadsController,
  ],
  providers: [
    AdminMoviesService,
    AdminCinemasService,
    AdminSessionsService,
    AdminPricesService,
    AdminSnacksService,
    AdminPromotionsService,
    AdminSettingsService,
  ],
})
export class AdminCatalogModule {}
