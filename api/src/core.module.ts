import { Module } from '@nestjs/common';
import { AuditService } from './audit/audit.service.js';
import { OneTimeCodes } from './auth/one-time-code.js';
import { PointsService } from './loyalty/points.service.js';
import { SmsService } from './notifications/sms.service.js';
import { RefundsService } from './refunds/refunds.service.js';
import { PrismaService } from './infra/prisma.service.js';
import { RedisService } from './infra/redis.service.js';
import { SettingsService } from './infra/settings.service.js';
import { JobsService } from './jobs/jobs.service.js';
import { Queues } from './jobs/queues.js';
import { MailService } from './notifications/mail.service.js';
import { OrderLifecycle } from './orders/order-lifecycle.service.js';
import { OrdersService } from './orders/orders.service.js';
import { MockProvider } from './payments/mock.provider.js';
import { PaymentProviders } from './payments/payment-providers.js';
import { PaymentsService } from './payments/payments.service.js';
import { PricingService } from './pricing/pricing.service.js';
import { RealtimePublisher } from './realtime/realtime.publisher.js';
import { HoldStore } from './seats/hold.store.js';

const services = [
  PrismaService,
  RedisService,
  SettingsService,
  Queues,
  RealtimePublisher,
  HoldStore,
  PricingService,
  OrderLifecycle,
  OrdersService,
  MockProvider,
  PaymentProviders,
  PaymentsService,
  MailService,
  SmsService,
  JobsService,
  AuditService,
  OneTimeCodes,
  PointsService,
  RefundsService,
];

/** Regras de negócio, sem HTTP: partilhado pela api e pelo worker. */
@Module({ providers: services, exports: services })
export class CoreModule {}
