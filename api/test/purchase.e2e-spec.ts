import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { Format, OrderStatus, Prisma } from '@prisma/client';
import { io } from 'socket.io-client';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { MINUTE_MS } from '../src/common/luanda.js';
import { PrismaService } from '../src/infra/prisma.service.js';
import { RedisService } from '../src/infra/redis.service.js';
import { SettingsService } from '../src/infra/settings.service.js';
import { JobsService } from '../src/jobs/jobs.service.js';
import { OrdersService } from '../src/orders/orders.service.js';
import { MockProvider } from '../src/payments/mock.provider.js';
import { PaymentsService } from '../src/payments/payments.service.js';
import { SeatsService } from '../src/seats/seats.service.js';
import { setupApp } from '../src/setup.js';
import { verifyTicket } from '../src/tickets/ticket-token.js';
import { ticketTokenFor } from '../src/orders/orders.service.js';

let app: NestExpressApplication;
let prisma: PrismaService;
let redis: RedisService;
let seats: SeatsService;
let orders: OrdersService;
let payments: PaymentsService;
let jobs: JobsService;

beforeAll(async () => {
  const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = setupApp(module.createNestApplication<NestExpressApplication>({ rawBody: true }));
  await app.listen(0);
  prisma = app.get(PrismaService);
  redis = app.get(RedisService);
  seats = app.get(SeatsService);
  orders = app.get(OrdersService);
  payments = app.get(PaymentsService);
  jobs = app.get(JobsService);
});

afterAll(() => app?.close());

afterEach(async () => {
  await prisma.setting.deleteMany();
  app.get(SettingsService).invalidate();
});

// --- cenário ---------------------------------------------------------------

interface Options {
  startsInMin?: number;
  ageRating?: number;
  stock?: number;
  format?: Format;
}

/** Cinema com uma fila A de 8 lugares: A7 VIP, A8 mobilidade reduzida. */
async function scenario({ startsInMin = 300, ageRating = 12, stock = 5, format = 'F2D' }: Options = {}) {
  const validFrom = new Date('2026-01-01');
  const cinema = await prisma.cinema.create({
    data: {
      name: 'Teste',
      address: 'Rua',
      city: 'Luanda',
      snacks: { create: { name: 'Pipoca', price: 2000, dailyStock: stock } },
      priceRules: {
        create: [
          { format: 'F2D', ticketType: 'NORMAL', amount: 3500, validFrom },
          { format: 'F2D', ticketType: 'CHILD', amount: 2500, validFrom },
          { format: 'VIP', ticketType: 'NORMAL', amount: 7500, validFrom },
        ],
      },
      rooms: {
        create: {
          name: 'Sala 1',
          formats: [format],
          seats: {
            create: Array.from({ length: 8 }, (_, i) => ({
              row: 'A',
              number: i + 1,
              x: i + 1,
              y: 0,
              kind: i === 6 ? ('VIP' as const) : i === 7 ? ('ACCESSIBLE' as const) : ('STANDARD' as const),
            })),
          },
        },
      },
    },
    include: { rooms: { include: { seats: { orderBy: { number: 'asc' } } } }, snacks: true },
  });
  const startsAt = new Date(Date.now() + startsInMin * MINUTE_MS);
  const session = await prisma.session.create({
    data: {
      startsAt,
      endsAt: new Date(startsAt.getTime() + 120 * MINUTE_MS),
      format,
      status: 'PUBLISHED',
      room: { connect: { id: cinema.rooms[0].id } },
      movie: {
        create: {
          title: 'Filme',
          slug: randomUUID(),
          synopsis: '',
          durationMin: 100,
          ageRating,
          language: 'PT',
          posterUrl: '',
          releaseDate: validFrom,
        },
      },
    },
  });
  const seatIds = cinema.rooms[0].seats.map((s) => s.id);
  return { session, cinema, snack: cinema.snacks[0], seat: (...n: number[]) => n.map((i) => seatIds[i - 1]) };
}

type Scenario = Awaited<ReturnType<typeof scenario>>;

async function placeOrder(
  s: Scenario,
  numbers: number[],
  extra: { device?: string; snacks?: number; promoCode?: string; email?: string; phone?: string } = {},
) {
  const device = extra.device ?? randomUUID();
  const hold = await seats.createHold(s.session.id, s.seat(...numbers), device, false);
  const order = await orders.create(
    {
      holdId: hold.holdId,
      tickets: hold.seatIds.map((seatId) => ({ seatId, type: 'NORMAL' as const })),
      snacks: extra.snacks ? [{ snackId: s.snack.id, quantity: extra.snacks }] : [],
      promoCode: extra.promoCode,
      acceptTerms: true,
      email: extra.email ?? `${randomUUID()}@exemplo.ao`,
      phone: extra.phone ?? `+2449${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
    },
    device,
  );
  return { ...order, device, hold };
}

const pay = (orderId: string, key: string = randomUUID()) =>
  payments.start(orderId, { method: 'MULTICAIXA_EXPRESS', phone: '+244923456789' }, key);

const statusOf = async (id: string): Promise<OrderStatus> =>
  (await prisma.order.findUniqueOrThrow({ where: { id } })).status;

const code = (code: string) => expect.objectContaining({ code });

/** Faz a reserva e o pedido expirarem já. */
async function expire(order: { id: string }, s: Scenario) {
  const keys = await redis.client.keys(`hold:${s.session.id}:*`);
  if (keys.length) await redis.client.del(keys);
  await prisma.order.update({ where: { id: order.id }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });
}

const promotion = (data: Partial<Prisma.PromotionCreateInput>) =>
  prisma.promotion.create({
    data: {
      code: `P${randomUUID().slice(0, 8).toUpperCase()}`,
      kind: 'FIXED',
      value: 1000,
      validFrom: new Date('2026-01-01'),
      validTo: new Date(Date.now() + 1e9),
      ...data,
    },
  });

// --- reservas --------------------------------------------------------------

describe('reserva de lugares', () => {
  it('RN-10/RN-11: 200 clientes em simultâneo, só um fica com os lugares', async () => {
    const s = await scenario();
    const results = await Promise.allSettled(
      Array.from({ length: 200 }, (_, i) =>
        seats.createHold(s.session.id, i % 2 ? s.seat(3, 4) : s.seat(4, 5), randomUUID(), false),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    // Nenhuma reserva parcial: exactamente dois lugares no Redis.
    expect(await redis.client.keys(`hold:${s.session.id}:*`)).toHaveLength(2);
  });

  it('RN-12: respeita o máximo de lugares', async () => {
    await prisma.setting.create({ data: { key: 'order.maxSeats', value: 2 } });
    app.get(SettingsService).invalidate();
    const s = await scenario();
    await expect(seats.createHold(s.session.id, s.seat(1, 2, 3), randomUUID(), false)).rejects.toEqual(code('TOO_MANY_SEATS'));
  });

  it('RN-13: a nova escolha substitui a anterior e o pedido pendente', async () => {
    const s = await scenario();
    const first = await placeOrder(s, [1, 2], { snacks: 2 });
    await seats.createHold(s.session.id, s.seat(2, 3), first.device, false);

    expect(await statusOf(first.id)).toBe('CANCELLED');
    const map = await seats.seatMap(s.session.id, randomUUID());
    expect(map.seats.filter((x) => x.taken).map((x) => x.number)).toEqual([2, 3]);
    const usage = await prisma.snackUsage.findFirstOrThrow({ where: { snackId: s.snack.id } });
    expect(usage.used).toBe(0);
  });

  it('RN-14: recusa deixar um lugar isolado, se a sala tiver a regra ligada', async () => {
    const s = await scenario();
    await seats.createHold(s.session.id, s.seat(1), randomUUID(), false);
    const tryGap = () => seats.createHold(s.session.id, s.seat(3), randomUUID(), false);
    await expect(tryGap()).rejects.toEqual(code('SINGLE_SEAT_GAP'));
    await prisma.room.update({ where: { id: s.session.roomId }, data: { noSingleGap: false } });
    await expect(tryGap()).resolves.toBeDefined();
  });

  it('RN-17: lugares bloqueados nunca estão livres', async () => {
    const s = await scenario();
    await prisma.seat.update({ where: { id: s.seat(1)[0] }, data: { kind: 'BLOCKED' } });
    await expect(seats.createHold(s.session.id, s.seat(1), randomUUID(), false)).rejects.toEqual(code('SEAT_TAKEN'));
    expect((await seats.seatMap(s.session.id, randomUUID())).seats[0].taken).toBe(true);
  });

  it('RN-18: mobilidade reduzida só com declaração, até 30 minutos antes', async () => {
    const early = await scenario();
    const hold = (s: Scenario, need: boolean) => seats.createHold(s.session.id, s.seat(8), randomUUID(), need);
    await expect(hold(early, false)).rejects.toEqual(code('ACCESSIBLE_RESTRICTED'));
    await expect(hold(early, true)).resolves.toBeDefined();
    await expect(hold(await scenario({ startsInMin: 20 }), false)).resolves.toBeDefined();
  });

  it('RN-03: a venda fecha 15 minutos depois do início', async () => {
    const open = await scenario({ startsInMin: -14 });
    const closed = await scenario({ startsInMin: -16 });
    await expect(seats.createHold(open.session.id, open.seat(1), randomUUID(), false)).resolves.toBeDefined();
    await expect(seats.createHold(closed.session.id, closed.seat(1), randomUUID(), false)).rejects.toEqual(code('SALES_CLOSED'));
  });

  it('RN-15: ao expirar, avisa os outros clientes em menos de 5 segundos', async () => {
    const s = await scenario();
    const { port } = app.getHttpServer().address() as AddressInfo;
    const socket = io(`http://127.0.0.1:${port}`, { transports: ['websocket'] });
    try {
      await socket.emitWithAck('session.join', { sessionId: s.session.id });
      await seats.createHold(s.session.id, s.seat(1), randomUUID(), false);
      const released = new Promise<{ seatIds: string[] }>((resolve) => socket.on('seats.released', resolve));
      await redis.client.pexpire(`hold:${s.session.id}:${s.seat(1)[0]}`, 50);
      const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('sem aviso')), 5000));
      expect(await Promise.race([released, timeout])).toEqual({ seatIds: s.seat(1) });
    } finally {
      socket.close();
    }
  });
});

// --- pedidos ---------------------------------------------------------------

describe('pedidos', () => {
  it('RN-20/RN-23/RN-27: total calculado no servidor, com lugar VIP e uma só taxa', async () => {
    const s = await scenario();
    const order = await placeOrder(s, [6, 7], { snacks: 1 });
    expect(order.total).toBe(3500 + 7500 + 2000 + 200);
  });

  it('RN-22: sem bilhete de Criança em filmes M/16', async () => {
    const s = await scenario({ ageRating: 16 });
    const device = randomUUID();
    const hold = await seats.createHold(s.session.id, s.seat(1), device, false);
    const quote = orders.quote({ holdId: hold.holdId, tickets: [{ seatId: s.seat(1)[0], type: 'CHILD' }] }, device);
    await expect(quote).rejects.toEqual(code('CHILD_NOT_ALLOWED'));
  });

  it('RN-24: limite total de usos, mesmo em simultâneo, e limite por cliente', async () => {
    const s = await scenario();
    const limited = await promotion({ maxUses: 1 });
    const results = await Promise.allSettled([1, 3, 5].map((n) => placeOrder(s, [n, n + 1], { promoCode: limited.code })));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);

    const s2 = await scenario();
    const perUser = await promotion({});
    const email = 'cliente@exemplo.ao';
    await placeOrder(s2, [1], { promoCode: perUser.code, email });
    await expect(placeOrder(s2, [2], { promoCode: perUser.code, email })).rejects.toEqual(code('PROMO_ALREADY_USED'));
  });

  it('RN-25: o desconto nunca baixa o total para menos do que a taxa', async () => {
    const s = await scenario();
    const promo = await promotion({ value: 50_000 });
    expect((await placeOrder(s, [1], { promoCode: promo.code })).total).toBe(200);
  });

  it('RN-60/RN-61: stock do bar limitado em simultâneo e fecho antes da sessão', async () => {
    const s = await scenario({ stock: 3 });
    const results = await Promise.allSettled([1, 3, 5].map((n) => placeOrder(s, [n, n + 1], { snacks: 2 })));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await orders.snacksFor(s.session.id))[0].available).toBe(1);

    const late = await scenario({ startsInMin: 20 });
    await expect(placeOrder(late, [1], { snacks: 1 })).rejects.toEqual(code('SNACKS_CLOSED'));
  });

  it('não aceita a reserva de outro dispositivo', async () => {
    const s = await scenario();
    const hold = await seats.createHold(s.session.id, s.seat(1), randomUUID(), false);
    const stolen = orders.quote({ holdId: hold.holdId, tickets: [{ seatId: s.seat(1)[0], type: 'NORMAL' }] }, randomUUID());
    await expect(stolen).rejects.toEqual(code('HOLD_EXPIRED'));
  });
});

// --- pagamentos ------------------------------------------------------------

describe('pagamentos', () => {
  it('RN-32: a mesma confirmação em simultâneo vende uma só vez', async () => {
    const s = await scenario();
    const order = await placeOrder(s, [1, 2]);
    const payment = await pay(order.id);
    const outcomes = await Promise.all(Array.from({ length: 10 }, () => payments.succeed(payment.id)));

    expect(outcomes.filter((o) => o === 'SOLD')).toHaveLength(1);
    expect(outcomes.filter((o) => o === 'ALREADY_PROCESSED')).toHaveLength(9);
    expect(await prisma.soldSeat.count({ where: { orderId: order.id } })).toBe(2);
    expect(await statusOf(order.id)).toBe('PAID');
    await jobs.issueTicket(order.id);
    expect(await statusOf(order.id)).toBe('ISSUED');
  });

  it('a mesma Idempotency-Key devolve o mesmo pagamento', async () => {
    const order = await placeOrder(await scenario(), [1]);
    const [a, b] = await Promise.all([pay(order.id, 'k1'), pay(order.id, 'k1')]);
    expect(a.id).toBe(b.id);
    await expect(pay(order.id, 'k2')).rejects.toEqual(code('PAYMENT_IN_PROGRESS'));
  });

  it('RN-16: Multicaixa Express prolonga a reserva 3 minutos', async () => {
    const s = await scenario();
    const order = await placeOrder(s, [1]);
    await pay(order.id);
    const { holdExpiresAt } = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(holdExpiresAt.getTime() - order.holdExpiresAt.getTime()).toBe(3 * MINUTE_MS);
    const ttl = await redis.client.pttl(`hold:${s.session.id}:${s.seat(1)[0]}`);
    expect(ttl).toBeGreaterThan(12.5 * MINUTE_MS);
  });

  it('RN-16: a referência nunca passa dos 30 minutos antes da sessão', async () => {
    const s = await scenario({ startsInMin: 50 });
    const order = await placeOrder(s, [1]);
    const payment = await payments.start(order.id, { method: 'MULTICAIXA_REFERENCE' }, 'k');
    expect(payment.expiresAt!.getTime()).toBe(s.session.startsAt.getTime() - 30 * MINUTE_MS);
  });

  it('RN-33: pago depois de expirar, com lugares livres, é emitido', async () => {
    const s = await scenario();
    const order = await placeOrder(s, [1, 2], { snacks: 2 });
    const payment = await pay(order.id);
    await payments.fail(payment.id, 'EXPIRED');
    await expire(order, s);
    await jobs.sweep();
    expect(await statusOf(order.id)).toBe('EXPIRED');

    expect(await payments.succeed(payment.id)).toBe('SOLD');
    expect(await statusOf(order.id)).toBe('PAID');
    const usage = await prisma.snackUsage.findFirstOrThrow({ where: { snackId: s.snack.id } });
    expect(usage.used).toBe(2);
  });

  it.each(['vendidos', 'reservados'])('RN-33: pago depois de expirar, com lugares já %s, é reembolsado', async (state) => {
    const s = await scenario();
    const late = await placeOrder(s, [1, 2]);
    const latePayment = await pay(late.id);
    await payments.fail(latePayment.id, 'EXPIRED');
    await expire(late, s);
    await jobs.sweep();

    const other = await placeOrder(s, [2, 3]);
    if (state === 'vendidos') await payments.succeed((await pay(other.id)).id);

    expect(await payments.succeed(latePayment.id)).toBe('REFUND');
    expect(await statusOf(late.id)).toBe('CANCELLED');
    expect(await prisma.soldSeat.count({ where: { orderId: late.id } })).toBe(0);
    await jobs.sweep();
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: latePayment.id } })).status).toBe('REFUNDED');

    // O outro cliente não é afectado.
    if (state === 'reservados') expect(await payments.succeed((await pay(other.id)).id)).toBe('SOLD');
    expect(await prisma.soldSeat.count({ where: { orderId: other.id } })).toBe(2);
  });

  it('RN-34/RN-35: uma falha permite tentar de novo, a terceira fecha o pedido', async () => {
    const s = await scenario();
    const order = await placeOrder(s, [1]);
    for (const expected of ['PENDING', 'PENDING', 'FAILED'] as const) {
      await payments.fail((await pay(order.id)).id, 'FAILED');
      expect(await statusOf(order.id)).toBe(expected);
    }
    const map = await seats.seatMap(s.session.id, randomUUID());
    expect(map.seats.every((x) => !x.taken)).toBe(true);
  });

  it('webhook: recusa assinatura errada e valor diferente', async () => {
    const order = await placeOrder(await scenario(), [1]);
    const payment = await pay(order.id);
    const { providerRef } = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    const send = (amount: number, signature?: string) => {
      const body = JSON.stringify({ providerRef, status: 'SUCCEEDED', amount });
      return request(app.getHttpServer())
        .post('/api/v1/payments/webhooks/mock')
        .set('Content-Type', 'application/json')
        .set('X-Mock-Signature', signature ?? app.get(MockProvider).sign(Buffer.from(body)))
        .send(body);
    };
    await send(order.total, 'f'.repeat(64)).expect(401);
    await send(1).expect(422);
    expect(await statusOf(order.id)).toBe('AWAITING_PAYMENT');
    await send(order.total).expect(204);
    await send(order.total).expect(204);
    expect(await statusOf(order.id)).toBe('PAID');
  });

  it('RN-05: a sessão fica ESGOTADA quando vende o último lugar', async () => {
    const s = await scenario({ startsInMin: 20 });
    const order = await placeOrder(s, [1, 2, 3, 4, 5, 6, 7, 8]);
    await payments.succeed((await pay(order.id)).id);
    expect((await prisma.session.findUniqueOrThrow({ where: { id: s.session.id } })).status).toBe('SOLD_OUT');
  });

  it('RN-36: sem métodos online, funciona em modo reserva', async () => {
    await prisma.setting.createMany({
      data: [
        { key: 'payments.express.enabled', value: false },
        { key: 'payments.reference.enabled', value: false },
      ],
    });
    app.get(SettingsService).invalidate();
    const s = await scenario();
    const order = await placeOrder(s, [1]);
    expect((await payments.methods()).methods).toEqual([]);
    await expect(pay(order.id)).rejects.toEqual(code('PAYMENT_METHOD_UNAVAILABLE'));

    await orders.reserve(order.id);
    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(saved.holdExpiresAt.getTime()).toBe(s.session.startsAt.getTime() - 30 * MINUTE_MS);
    expect(saved.total).toBe(3500); // RN-23: sem taxa na bilheteira
    // Uma nova escolha do mesmo cliente não desfaz a reserva confirmada.
    await seats.createHold(s.session.id, s.seat(2), order.device, false);
    expect(await statusOf(order.id)).toBe('PENDING');
  });
});

// --- HTTP ------------------------------------------------------------------

describe('API', () => {
  it('compra completa por HTTP e bilhete protegido por token', async () => {
    const s = await scenario();
    const client = request.agent(app.getHttpServer());
    await client.get(`/api/v1/sessions/${s.session.id}/seats`).expect(200);
    const hold = await client.post('/api/v1/holds').send({ sessionId: s.session.id, seatIds: s.seat(1, 2) }).expect(201);
    const order = await client
      .post('/api/v1/orders')
      .send({
        holdId: hold.body.holdId,
        tickets: s.seat(1, 2).map((seatId) => ({ seatId, type: 'NORMAL' })),
        email: 'Cliente@Exemplo.ao',
        phone: '923 456 789',
        acceptTerms: true,
        total: 1, // RN-27: ignorado
      })
      .expect(201);
    expect(order.body.total).toBe(7200);

    const { id, code: orderCode, accessToken } = order.body;
    await client.post(`/api/v1/orders/${id}/pay`).set('Idempotency-Key', 'a').send({ method: 'MULTICAIXA_EXPRESS' }).expect(404);
    const payment = await client
      .post(`/api/v1/orders/${id}/pay`)
      .set('Idempotency-Key', 'a')
      .set('X-Order-Token', accessToken)
      .send({ method: 'MULTICAIXA_EXPRESS', phone: '923456789' })
      .expect(200);
    await payments.succeed(payment.body.id);
    await jobs.issueTicket(id);

    await request(app.getHttpServer()).get(`/api/v1/orders/${orderCode}`).expect(404);
    const view = await request(app.getHttpServer())
      .get(`/api/v1/orders/${orderCode}`)
      .set('X-Order-Token', accessToken)
      .expect(200);
    expect(view.body).toMatchObject({ status: 'ISSUED', email: 'cliente@exemplo.ao', items: [{ seat: 'A1' }, { seat: 'A2' }] });
    expect(view.body.qrSvg).toContain('<svg');

    const details = await orders.findDetails(id);
    expect(verifyTicket(ticketTokenFor(details))).toEqual({ o: id, s: s.session.id, n: 2, v: 1 });

    const pdf = await request(app.getHttpServer())
      .get(`/api/v1/orders/${orderCode}/ticket.pdf?t=${accessToken}`)
      .buffer(true)
      .expect(200)
      .expect('Content-Type', /pdf/);
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('RN-06: classifica a ocupação com vendidos e reservados', async () => {
    const s = await scenario({ startsInMin: 20 });
    const availability = async () =>
      (await request(app.getHttpServer()).get(`/api/v1/sessions?cinema=${s.cinema.id}`).expect(200)).body[0].availability;
    expect(await availability()).toBe('AVAILABLE');
    await seats.createHold(s.session.id, s.seat(1, 2, 3, 4, 5, 6, 7), randomUUID(), false);
    expect(await availability()).toBe('ALMOST_FULL');
    await seats.createHold(s.session.id, s.seat(8), randomUUID(), false);
    expect(await availability()).toBe('SOLD_OUT');
  });

  it('devolve erros no formato { code, message, details }', async () => {
    const res = await request(app.getHttpServer()).post('/api/v1/holds').send({ seatIds: [] }).expect(400);
    expect(res.body).toMatchObject({ code: 'VALIDATION_ERROR', message: 'Dados inválidos.' });
  });
});
