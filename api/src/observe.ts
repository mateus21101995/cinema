import { createObserveModule } from '@nestjs/observe';

// NestJS Observe (rastreio, métricas e logs). Só fica activo com OBSERVE_APP_KEY e
// OBSERVE_APP_SECRET no .env; sem eles não envia nada para fora (ver README).
export const { ObserveModule, ObserveInstrument } = createObserveModule();

export const observeEnabled = () => Boolean(process.env.OBSERVE_APP_KEY && process.env.OBSERVE_APP_SECRET);

export const observeModule = (serviceId: 'api' | 'worker') =>
  ObserveModule.forRoot({ enabled: observeEnabled(), serviceId });
