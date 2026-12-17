import { Injectable, Logger } from '@nestjs/common';
import type { PaymentMethod } from '@prisma/client';
import { SettingsService } from '../infra/settings.service.js';
import { MockProvider } from './mock.provider.js';
import type { PaymentProvider } from './payment-provider.js';

const ONLINE_METHODS = [
  { method: 'MULTICAIXA_EXPRESS', setting: 'payments.express.enabled' },
  { method: 'MULTICAIXA_REFERENCE', setting: 'payments.reference.enabled' },
] as const;

@Injectable()
export class PaymentProviders {
  readonly simulated = process.env.PAYMENT_PROVIDER_MODE === 'mock';
  private readonly providers: PaymentProvider[];

  constructor(
    private readonly settings: SettingsService,
    mock: MockProvider,
  ) {
    // Modo live: registar aqui o adaptador do gateway quando houver contrato (cap. 10).
    this.providers = this.simulated ? [mock] : [];
    const logger = new Logger(PaymentProviders.name);
    if (this.simulated) logger.warn('Pagamentos SIMULADOS (PAYMENT_PROVIDER_MODE=mock): ninguém é cobrado.');
    else logger.warn('Nenhum gateway de pagamento integrado: o site funciona em modo reserva.');
  }

  /** Métodos ligados na configuração e com fornecedor disponível (RN-36). */
  async activeMethods(): Promise<PaymentMethod[]> {
    const active: PaymentMethod[] = [];
    for (const { method, setting } of ONLINE_METHODS) {
      if (this.forMethod(method) && (await this.settings.get(setting))) active.push(method);
    }
    return active;
  }

  forMethod(method: PaymentMethod) {
    return this.providers.find((p) => p.methods.includes(method));
  }

  byKey(key: string) {
    return this.providers.find((p) => p.key === key);
  }
}
