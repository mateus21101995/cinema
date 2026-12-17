import type { Order, Payment, PaymentMethod } from '@prisma/client';

export interface CreatedPayment {
  providerRef: string;
  expiresAt: Date;
  /** Dados a mostrar ao cliente, ex.: entidade e referência Multicaixa. */
  instructions?: Record<string, string>;
}

export interface PaymentNotification {
  providerRef: string;
  status: 'SUCCEEDED' | 'FAILED';
  amount: number;
}

/**
 * Adaptador de um fornecedor de pagamento (cap. 10.1). O gateway real do Multicaixa
 * Express entra como mais uma implementação, registada em PaymentProviders.
 */
export interface PaymentProvider {
  readonly key: string;
  readonly methods: readonly PaymentMethod[];
  createPayment(
    order: Order,
    payment: Payment,
    input: { phone?: string; expiresAt: Date },
  ): Promise<CreatedPayment>;
  verifyWebhook(headers: Record<string, unknown>, rawBody: Buffer): boolean;
  parseWebhook(body: unknown): PaymentNotification;
  getStatus(providerRef: string): Promise<'PENDING' | 'SUCCEEDED' | 'FAILED'>;
  /** Pode ser repetido após uma falha: usar payment.id como chave de idempotência. */
  refund(payment: Payment, amount: number): Promise<void>;
}
