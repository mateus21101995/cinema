import { Injectable } from '@nestjs/common';
import type { Session } from '@prisma/client';
import { MINUTE_MS } from '../common/luanda.js';
import { PrismaService } from '../infra/prisma.service.js';
import { SettingsService } from '../infra/settings.service.js';
import type { VipSeatPolicy } from './pricing.js';

@Injectable()
export class PricingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  /** Tabela de preços do cinema em vigor à data da sessão. */
  rules(cinemaId: string, at: Date) {
    return this.prisma.priceRule.findMany({
      where: { cinemaId, validFrom: { lte: at }, OR: [{ validTo: null }, { validTo: { gt: at } }] },
      orderBy: { validFrom: 'asc' }, // a regra mais recente fica por último e ganha
    });
  }

  async vipPolicy(): Promise<VipSeatPolicy> {
    const mode = await this.settings.get('pricing.vipSeatMode');
    return { mode: mode === 'SURCHARGE' ? 'SURCHARGE' : 'VIP_TABLE', surcharge: await this.settings.get('pricing.vipSeatSurchargeKz') };
  }

  /** RN-03 */
  async isOnSale(session: Pick<Session, 'status' | 'startsAt'>) {
    const minutes = await this.settings.get('sales.closeAfterStartMinutes');
    return (
      (session.status === 'PUBLISHED' || session.status === 'SOLD_OUT') &&
      Date.now() < session.startsAt.getTime() + minutes * MINUTE_MS
    );
  }
}
