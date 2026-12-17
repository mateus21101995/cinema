import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import type { TicketType } from '@prisma/client';
import { BusinessError, notFound } from '../common/errors.js';
import { luandaWeekday, MINUTE_MS } from '../common/luanda.js';
import { PrismaService } from '../infra/prisma.service.js';
import { SettingsService } from '../infra/settings.service.js';
import { PaymentProviders } from '../payments/payment-providers.js';
import { PaymentsService } from '../payments/payments.service.js';
import { childAllowed, seatPrices } from '../pricing/pricing.js';
import { PricingService } from '../pricing/pricing.service.js';
import { HoldStore } from '../seats/hold.store.js';
import type { ExchangeDto, ExchangeQuoteDto } from './account.dto.js';
import { assertExchangeable, EXCHANGE_KEY_PREFIX, exchangeDeadline, type ExchangePlan } from './exchange-settlement.js';

/**
 * Troca de sessão pelo cliente (RN-40, RN-41, RN-43, RN-44, RN-52).
 *
 * O cliente escolhe os lugares novos no mapa normal (POST /holds, a mesma reserva de 10 minutos)
 * e confirma aqui. Decisões onde o documento é omisso:
 * - o número de lugares mantém-se; o tipo de bilhete de cada lugar pode mudar;
 * - os snacks acompanham o pedido; por isso só se troca para outro cinema se o pedido não tiver snacks;
 * - o desconto do código promocional e dos pontos mantém-se (nunca acima do novo subtotal);
 * - a taxa de serviço não é devolvida nem cobrada de novo (RN-43);
 * - diferença a pagar: com o crédito da conta (se chegar para toda a diferença) ou por
 *   Multicaixa (Express ou Referência) pela diferença inteira; não se misturam, para que
 *   um pagamento falhado nunca deixe crédito preso;
 * - diferença a favor do cliente: vai para crédito na conta (RN-41), nunca em dinheiro.
 */
@Injectable()
export class ExchangeService {
  private readonly logger = new Logger(ExchangeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly holds: HoldStore,
    private readonly pricing: PricingService,
    private readonly providers: PaymentProviders,
    private readonly payments: PaymentsService,
  ) {}

  async quote(userId: string, orderId: string, dto: ExchangeQuoteDto, deviceId: string) {
    const { plan, newSession, oldTickets, credit } = await this.plan(userId, orderId, dto, deviceId);
    return {
      newSession: {
        id: newSession.id,
        startsAt: newSession.startsAt,
        format: newSession.format,
        room: newSession.room.name,
        cinema: newSession.room.cinema.name,
        movie: newSession.movie.title,
      },
      items: plan.items,
      oldTickets,
      newTickets: plan.items.reduce((s, i) => s + i.price, 0),
      extra: plan.extra,
      creditBack: plan.creditBack,
      newTotal: plan.total,
      credit,
      methods: plan.extra > 0 ? await this.providers.activeMethods() : [],
      canPayWithCredit: plan.extra > 0 && credit >= plan.extra,
    };
  }

  async exchange(userId: string, orderId: string, dto: ExchangeDto, deviceId: string) {
    const { plan, newSession, credit } = await this.plan(userId, orderId, dto, deviceId);
    const settlement = this.payments.exchanges;
    if (plan.extra === 0) {
      await settlement.run({ ...plan, paidWith: 'NONE' });
      return { status: 'DONE' as const, creditBack: plan.creditBack };
    }
    const payWith = dto.payWith ?? (credit >= plan.extra ? 'CREDIT' : undefined);
    if (payWith === 'CREDIT') {
      if (credit < plan.extra) throw new BusinessError('NOT_ENOUGH_CREDIT', 'Não tens crédito suficiente para pagar a diferença.');
      await settlement.run({ ...plan, paidWith: 'CREDIT' });
      return { status: 'DONE' as const, creditBack: 0, paid: plan.extra };
    }
    if (!payWith) throw new BusinessError('PAYMENT_REQUIRED', 'Escolhe como pagar a diferença.');

    // Diferença paga ao fornecedor: a troca é feita quando o pagamento for confirmado (PaymentsService.succeed).
    const provider = this.providers.forMethod(payWith);
    if (!provider || !(await this.providers.activeMethods()).includes(payWith)) {
      throw new BusinessError('PAYMENT_METHOD_UNAVAILABLE', 'Este método de pagamento não está disponível.');
    }
    if (payWith === 'MULTICAIXA_EXPRESS' && !dto.phone) {
      throw new BusinessError('PHONE_REQUIRED', 'Indica o telemóvel associado ao Multicaixa Express.');
    }
    const until = await this.paymentDeadline(payWith, newSession.startsAt);
    // Os lugares novos ficam guardados enquanto se espera pelo pagamento (mais 3 minutos de margem, RN-16).
    if (!(await this.holds.extend(plan.holdId, new Date(until.getTime() + 3 * MINUTE_MS)))) throw holdExpired();

    const order = await this.prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    const payment = await this.prisma.payment.create({
      data: {
        orderId,
        method: payWith,
        amount: plan.extra,
        provider: provider.key,
        idempotencyKey: `${EXCHANGE_KEY_PREFIX}${randomUUID()}`,
        expiresAt: until,
      },
    });
    await settlement.saveState(payment.id, { ...plan, paidWith: 'PROVIDER' }, until);
    try {
      const created = await provider.createPayment(order, payment, { phone: dto.phone, expiresAt: until });
      const updated = await this.prisma.payment.update({
        where: { id: payment.id },
        data: {
          status: 'PENDING',
          providerRef: created.providerRef,
          expiresAt: created.expiresAt,
          instructions: created.instructions,
          checkedAt: new Date(),
        },
      });
      return {
        status: 'PAYMENT_PENDING' as const,
        paymentId: updated.id,
        amount: updated.amount,
        method: updated.method,
        expiresAt: updated.expiresAt,
        instructions: updated.instructions,
      };
    } catch (error) {
      this.logger.error(`Falha ao criar o pagamento da troca ${payment.id}`, error instanceof Error ? error.stack : error);
      await this.prisma.payment.update({ where: { id: payment.id }, data: { status: 'FAILED' } });
      throw new BusinessError('PAYMENT_PROVIDER_ERROR', 'Não foi possível contactar o serviço de pagamento. Tenta de novo.', HttpStatus.BAD_GATEWAY);
    }
  }

  /** Estado do pagamento da diferença: o site consulta até a troca ficar feita ou falhar. */
  async paymentStatus(userId: string, orderId: string, paymentId: string) {
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, orderId, order: { userId }, idempotencyKey: { startsWith: EXCHANGE_KEY_PREFIX } },
    });
    if (!payment) throw notFound('Pagamento');
    const status =
      payment.status === 'SUCCEEDED' ? 'DONE' : payment.status === 'REFUND_PENDING' || payment.status === 'REFUNDED' ? 'REFUNDED' : payment.status === 'FAILED' || payment.status === 'EXPIRED' ? 'FAILED' : 'PENDING';
    return { status, expiresAt: payment.expiresAt, instructions: payment.instructions, amount: payment.amount };
  }

  private async paymentDeadline(method: 'MULTICAIXA_EXPRESS' | 'MULTICAIXA_REFERENCE', startsAt: Date) {
    const now = Date.now();
    if (method === 'MULTICAIXA_EXPRESS') return new Date(now + (await this.settings.get('payments.expressTimeoutSeconds')) * 1000);
    const minutes = await this.settings.get('hold.referenceMinutes');
    const closeBefore = await this.settings.get('hold.referenceCloseBeforeMinutes');
    const until = Math.min(now + minutes * MINUTE_MS, startsAt.getTime() - closeBefore * MINUTE_MS);
    if (until <= now) throw new BusinessError('REFERENCE_TOO_LATE', 'Já não há tempo para pagar por referência antes desta sessão.');
    return new Date(until);
  }

  /** Valida o pedido e a nova escolha e calcula os valores (RN-26: preços do momento). */
  private async plan(userId: string, orderId: string, dto: ExchangeQuoteDto, deviceId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { items: true, snacks: true, session: { include: { room: true } } },
    });
    if (!order) throw notFound('Pedido');
    assertExchangeable(order, userId);
    const minutes = await this.settings.get('exchange.untilMinutesBefore');
    if (Date.now() >= exchangeDeadline(order.session.startsAt, minutes).getTime()) {
      throw new BusinessError('TOO_LATE', `Só é possível trocar até ${formatMinutes(minutes)} antes da sessão.`); // RN-40
    }

    const hold = await this.holds.get(dto.holdId);
    if (!hold || hold.deviceId !== deviceId) throw holdExpired();
    const newSession = await this.prisma.session.findUniqueOrThrow({
      where: { id: hold.sessionId },
      include: { movie: true, room: { include: { cinema: true, seats: { where: { id: { in: hold.seatIds } } } } } },
    });
    if (!(await this.pricing.isOnSale(newSession))) {
      throw new BusinessError('SALES_CLOSED', 'A venda online para a nova sessão está fechada.');
    }
    if (hold.seatIds.length !== order.items.length) {
      throw new BusinessError('SEAT_COUNT', `Escolhe ${order.items.length} ${order.items.length === 1 ? 'lugar' : 'lugares'}, tantos como no pedido.`);
    }
    if (order.snacks.length && newSession.room.cinemaId !== order.session.room.cinemaId) {
      throw new BusinessError('SNACKS_OTHER_CINEMA', 'Este pedido tem snacks: só podes trocar para uma sessão do mesmo cinema.');
    }
    const types = new Map<string, TicketType>(dto.tickets.map((t) => [t.seatId, t.type]));
    if (types.size !== hold.seatIds.length || !hold.seatIds.every((id) => types.has(id))) {
      throw new BusinessError('TICKETS_MISMATCH', 'Escolhe um tipo de bilhete para cada lugar.');
    }
    if (!childAllowed(newSession.movie.ageRating) && [...types.values()].includes('CHILD')) {
      throw new BusinessError('CHILD_NOT_ALLOWED', `Este filme é M/${newSession.movie.ageRating}: não há bilhete de Criança.`);
    }

    const [rules, vip] = await Promise.all([this.pricing.rules(newSession.room.cinemaId, newSession.startsAt), this.pricing.vipPolicy()]);
    const weekday = luandaWeekday(newSession.startsAt);
    const items = newSession.room.seats.map((seat) => {
      const ticketType = types.get(seat.id)!;
      const price = seatPrices(rules, newSession.format, seat.kind, weekday, vip)[ticketType];
      if (price === undefined) throw new BusinessError('PRICE_NOT_DEFINED', 'Este tipo de bilhete não está à venda para esta sessão.');
      return { seatId: seat.id, ticketType, price };
    });

    const oldTickets = order.items.reduce((s, i) => s + i.price, 0);
    const newTickets = items.reduce((s, i) => s + i.price, 0);
    const subtotal = order.subtotal - oldTickets + newTickets;
    // RN-25: os descontos já dados mantêm-se, mas nunca acima do novo subtotal.
    const discount = Math.min(order.discount, subtotal);
    const pointsDiscount = Math.min(order.pointsDiscount, subtotal - discount);
    const total = subtotal - discount - pointsDiscount + order.serviceFee;
    const plan: ExchangePlan = {
      orderId,
      userId,
      sessionId: newSession.id,
      holdId: hold.id,
      items,
      subtotal,
      discount,
      pointsDiscount,
      total,
      extra: Math.max(0, total - order.total),
      creditBack: Math.max(0, order.total - total),
      paidWith: 'NONE',
    };
    const { credit } = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { credit: true } });
    return { plan, newSession, oldTickets, credit };
  }
}

const formatMinutes = (m: number) => (m % 60 === 0 ? `${m / 60} ${m === 60 ? 'hora' : 'horas'}` : `${m} minutos`);
const holdExpired = () =>
  new BusinessError('HOLD_EXPIRED', 'A reserva dos lugares novos expirou. Escolhe de novo.', HttpStatus.GONE);
