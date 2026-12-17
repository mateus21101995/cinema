import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { Role } from '@prisma/client';
import { io } from 'socket.io-client';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { hashSecret } from '../src/auth/password.js';
import { signAccess } from '../src/auth/tokens.js';
import { MINUTE_MS } from '../src/common/luanda.js';
import { PrismaService } from '../src/infra/prisma.service.js';
import { SettingsService } from '../src/infra/settings.service.js';
import { JobsService } from '../src/jobs/jobs.service.js';
import { OrdersService } from '../src/orders/orders.service.js';
import { PaymentsService } from '../src/payments/payments.service.js';
import { SeatsService } from '../src/seats/seats.service.js';
import { setupApp } from '../src/setup.js';

let app: NestExpressApplication;
let prisma: PrismaService;
let seats: SeatsService;
let orders: OrdersService;
let payments: PaymentsService;
let jobs: JobsService;

beforeAll(async () => {
  const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = setupApp(module.createNestApplication<NestExpressApplication>({ rawBody: true }));
  await app.listen(0);
  prisma = app.get(PrismaService);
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

const http = () => request(app.getHttpServer());
const api = (path: string) => `/api/v1${path}`;

// --- cenário ---------------------------------------------------------------

/** Cinema com uma fila A de 20 lugares (A20 VIP) e uma sessão publicada. */
async function scenario({ startsInMin = 300, ageRating = 12 } = {}) {
  const validFrom = new Date('2026-01-01');
  const cinema = await prisma.cinema.create({
    data: {
      name: `Cinema ${randomUUID().slice(0, 6)}`,
      address: 'Rua',
      city: 'Luanda',
      snacks: { create: { name: 'Pipoca', price: 2000, dailyStock: 50 } },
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
          formats: ['F2D'],
          noSingleGap: false,
          seats: {
            create: Array.from({ length: 20 }, (_, i) => ({ row: 'A', number: i + 1, x: i + 1, y: 0, kind: i === 19 ? ('VIP' as const) : ('STANDARD' as const) })),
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
      format: 'F2D',
      status: 'PUBLISHED',
      room: { connect: { id: cinema.rooms[0].id } },
      movie: {
        create: { title: 'Filme', slug: randomUUID(), synopsis: '', durationMin: 100, ageRating, language: 'PT', posterUrl: '', releaseDate: validFrom },
      },
    },
  });
  const ids = cinema.rooms[0].seats.map((s) => s.id);
  return { cinema, session, snack: cinema.snacks[0], seat: (...n: number[]) => n.map((i) => ids[i - 1]), range: (a: number, b: number) => ids.slice(a - 1, b) };
}
type Scenario = Awaited<ReturnType<typeof scenario>>;

/** Funcionário do backoffice e o respectivo token (audience backoffice). */
async function staff(role: Role, cinemaId: string | null, extra: { password?: string } = {}) {
  const user = await prisma.user.create({
    data: {
      name: `${role} ${randomUUID().slice(0, 4)}`,
      email: `${randomUUID()}@exemplo.ao`,
      role,
      cinemaId,
      passwordHash: extra.password ? await hashSecret(extra.password) : null,
    },
  });
  const token = await signAccess({ id: user.id, role, cinemaId, audience: 'backoffice' });
  return { user, token, auth: { Authorization: `Bearer ${token}` } };
}

/** Venda ao balcão completa: reserva, venda. */
async function sell(token: string, s: Scenario, seatIds: string[], body: Record<string, unknown> = {}) {
  const auth = { Authorization: `Bearer ${token}` };
  const hold = await http().post(api('/admin/box-office/holds')).set(auth).send({ sessionId: s.session.id, seatIds });
  expect(hold.status).toBe(201);
  const res = await http()
    .post(api('/admin/box-office/orders'))
    .set(auth)
    .send({ holdId: hold.body.holdId, tickets: seatIds.map((seatId) => ({ seatId, type: 'NORMAL' })), method: 'CASH', ...body });
  return res;
}

/** Compra online paga (Multicaixa Express simulado), já emitida. */
async function onlinePaid(s: Scenario, numbers: number[]) {
  const device = randomUUID();
  const hold = await seats.createHold(s.session.id, s.seat(...numbers), device, false);
  const order = await orders.create(
    {
      holdId: hold.holdId,
      tickets: hold.seatIds.map((seatId) => ({ seatId, type: 'NORMAL' as const })),
      snacks: [],
      acceptTerms: true,
      email: `${randomUUID()}@exemplo.ao`,
      phone: '+244923456789',
    },
    device,
  );
  const payment = await payments.start(order.id, { method: 'MULTICAIXA_EXPRESS', phone: '+244923456789' }, randomUUID());
  expect(await payments.succeed(payment.id)).toBe('SOLD');
  await jobs.issueTicket(order.id);
  return order;
}

const setting = async (key: string, value: unknown) => {
  await prisma.setting.upsert({ where: { key }, create: { key, value: value as never }, update: { value: value as never } });
  app.get(SettingsService).invalidate();
};

// --- bilheteira ------------------------------------------------------------

describe('bilheteira', () => {
  it('RN-12/RN-23: vende 12 lugares ao balcão, sem taxa de serviço, e emite o bilhete', async () => {
    const s = await scenario();
    const box = await staff('BOX_OFFICE', s.cinema.id);
    const manager = await staff('MANAGER', s.cinema.id);

    // Cap. 9.5: o painel do gestor recebe sale.created em tempo real.
    const { port } = app.getHttpServer().address() as AddressInfo;
    const socket = io(`http://127.0.0.1:${port}`, { transports: ['websocket'] });
    try {
      const joined = await socket.emitWithAck('cinema.join', { scope: 'admin', token: manager.token });
      expect(joined.ok).toBe(true);
      const event = new Promise<{ code: string; channel: string; total: number }>((resolve) => socket.on('sale.created', resolve));

      // Online o máximo é 10 (RN-12).
      await expect(seats.createHold(s.session.id, s.range(1, 12), randomUUID(), false)).rejects.toMatchObject({ code: 'TOO_MANY_SEATS' });

      const res = await sell(box.token, s, s.range(1, 12), { cashReceived: 50_000, nif: '5000000000' });
      expect(res.status).toBe(201);
      expect(res.body.change).toBe(50_000 - 12 * 3500);
      expect(res.body.order).toMatchObject({ status: 'ISSUED', serviceFee: 0, total: 12 * 3500 });
      expect(res.body.order.qrSvg).toContain('<svg');

      const order = await prisma.order.findUniqueOrThrow({ where: { id: res.body.order.id }, include: { payments: true } });
      expect(order).toMatchObject({ channel: 'BOX_OFFICE', sellerId: box.user.id, nif: '5000000000', serviceFee: 0 });
      expect(order.payments).toEqual([expect.objectContaining({ method: 'CASH', status: 'SUCCEEDED', provider: 'box-office', amount: 42_000 })]);
      expect(await prisma.soldSeat.count({ where: { orderId: order.id } })).toBe(12);

      const sale = await Promise.race([event, new Promise((_, reject) => setTimeout(() => reject(new Error('sem sale.created')), 5000))]);
      expect(sale).toMatchObject({ code: order.code, channel: 'BOX_OFFICE', total: 42_000 });
    } finally {
      socket.close();
    }
  });

  it('dinheiro insuficiente é recusado e o pedido não é criado', async () => {
    const s = await scenario();
    const box = await staff('BOX_OFFICE', s.cinema.id);
    const res = await sell(box.token, s, s.seat(1, 2), { cashReceived: 5000 });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('CASH_SHORT');
    expect(await prisma.order.count({ where: { sessionId: s.session.id } })).toBe(0);
  });

  it('RN-03: vende depois do fecho online, até 30 minutos depois do início', async () => {
    const late = await scenario({ startsInMin: -20 });
    const box = await staff('BOX_OFFICE', late.cinema.id);
    await expect(seats.createHold(late.session.id, late.seat(1), randomUUID(), false)).rejects.toMatchObject({ code: 'SALES_CLOSED' });
    const res = await sell(box.token, late, late.seat(1, 2), { method: 'TPA' });
    expect(res.status).toBe(201);
    expect(res.body.order.status).toBe('ISSUED');

    const closed = await scenario({ startsInMin: -31 });
    const box2 = await staff('BOX_OFFICE', closed.cinema.id);
    const hold = await http().post(api('/admin/box-office/holds')).set(box2.auth).send({ sessionId: closed.session.id, seatIds: closed.seat(1) });
    expect(hold.status).toBe(422);
    expect(hold.body.code).toBe('SALES_CLOSED');
  });

  it('RN-11: o mesmo lugar ao mesmo tempo online e ao balcão, só um fica com ele', async () => {
    for (let round = 0; round < 5; round++) {
      const s = await scenario();
      const box = await staff('BOX_OFFICE', s.cinema.id);
      const [online, counter] = await Promise.allSettled([
        seats.createHold(s.session.id, s.seat(5), randomUUID(), false),
        http()
          .post(api('/admin/box-office/holds'))
          .set(box.auth)
          .send({ sessionId: s.session.id, seatIds: s.seat(5) })
          .then((r) => (r.status === 201 ? r.body : Promise.reject(new Error(r.body.code)))),
      ]);
      expect([online.status, counter.status].filter((x) => x === 'fulfilled')).toHaveLength(1);
    }

    // Depois de vendido ao balcão, o site não consegue reservar o lugar.
    const s = await scenario();
    const box = await staff('BOX_OFFICE', s.cinema.id);
    expect((await sell(box.token, s, s.seat(3))).status).toBe(201);
    await expect(seats.createHold(s.session.id, s.seat(3), randomUUID(), false)).rejects.toMatchObject({ code: 'SEAT_TAKEN' });
    // E um lugar vendido online não se vende ao balcão.
    await onlinePaid(s, [7]);
    const taken = await http().post(api('/admin/box-office/holds')).set(box.auth).send({ sessionId: s.session.id, seatIds: s.seat(7) });
    expect(taken.status).toBe(409);
  });

  it('cap. 10.5: recebe o pagamento de uma reserva do site e emite o bilhete', async () => {
    await setting('payments.express.enabled', false);
    await setting('payments.reference.enabled', false);
    const s = await scenario();
    const box = await staff('BOX_OFFICE', s.cinema.id);
    const device = randomUUID();
    const hold = await seats.createHold(s.session.id, s.seat(1, 2), device, false);
    const created = await orders.create(
      { holdId: hold.holdId, tickets: hold.seatIds.map((seatId) => ({ seatId, type: 'NORMAL' as const })), snacks: [], acceptTerms: true, email: 'r@exemplo.ao', phone: '+244923456789' },
      device,
    );
    await orders.reserve(created.id);

    const found = await http().get(api(`/admin/box-office/orders/by-code/${created.code.toLowerCase()}`)).set(box.auth);
    expect(found.status).toBe(200);
    expect(found.body).toMatchObject({ reservation: true, status: 'PENDING', total: 7000, serviceFee: 0 });

    const paid = await http().post(api(`/admin/box-office/orders/${created.id}/pay`)).set(box.auth).send({ method: 'TPA' });
    expect(paid.status).toBe(200);
    expect(paid.body.order.status).toBe('ISSUED');
    const order = await prisma.order.findUniqueOrThrow({ where: { id: created.id }, include: { payments: true } });
    expect(order.sellerId).toBe(box.user.id);
    expect(order.payments).toEqual([expect.objectContaining({ method: 'TPA', status: 'SUCCEEDED', provider: 'box-office', amount: 7000 })]);
    expect(await prisma.soldSeat.count({ where: { orderId: created.id } })).toBe(2);

    // Pagar outra vez não cria outro pagamento.
    const again = await http().post(api(`/admin/box-office/orders/${created.id}/pay`)).set(box.auth).send({ method: 'TPA' });
    expect(again.status).toBe(409);

    // Reimpressão do bilhete em PDF.
    const pdf = await http().get(api(`/admin/box-office/orders/${created.id}/ticket.pdf`)).set(box.auth);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
  });

  it('cap. 10.5: uma reserva fora de prazo já não se paga', async () => {
    await setting('payments.express.enabled', false);
    await setting('payments.reference.enabled', false);
    const s = await scenario();
    const box = await staff('BOX_OFFICE', s.cinema.id);
    const device = randomUUID();
    const hold = await seats.createHold(s.session.id, s.seat(4), device, false);
    const created = await orders.create(
      { holdId: hold.holdId, tickets: [{ seatId: hold.seatIds[0], type: 'NORMAL' }], snacks: [], acceptTerms: true, email: 'x@exemplo.ao', phone: '+244923456789' },
      device,
    );
    await orders.reserve(created.id);
    await prisma.order.update({ where: { id: created.id }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });
    const res = await http().post(api(`/admin/box-office/orders/${created.id}/pay`)).set(box.auth).send({ method: 'CASH' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('RESERVATION_EXPIRED');
  });
});

// --- reembolsos ------------------------------------------------------------

describe('reembolsos', () => {
  it('RN-46: acima de 50.000 Kz a bilheteira cria um pedido de aprovação e o gestor aprova', async () => {
    const s = await scenario();
    const box = await staff('BOX_OFFICE', s.cinema.id);
    const manager = await staff('MANAGER', s.cinema.id);
    const sale = await sell(box.token, s, s.range(1, 15)); // 52.500 Kz
    expect(sale.status).toBe(201);
    const orderId = sale.body.order.id;

    const noReason = await http().post(api(`/admin/orders/${orderId}/refund`)).set(box.auth).send({ reason: '' });
    expect(noReason.status).toBe(400);

    const requested = await http().post(api(`/admin/orders/${orderId}/refund`)).set(box.auth).send({ reason: 'Cliente enganou-se na sessão' });
    expect(requested.status).toBe(200);
    expect(requested.body.status).toBe('PENDING_APPROVAL');
    expect((await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe('ISSUED');

    const queue = await http().get(api('/admin/refunds?status=PENDING_APPROVAL')).set(manager.auth);
    expect(queue.status).toBe(200);
    const pending = queue.body.items.find((r: { order: { id: string } }) => r.order.id === orderId);
    expect(pending).toMatchObject({ amount: 52_500, status: 'PENDING_APPROVAL', reason: 'Cliente enganou-se na sessão' });

    // A bilheteira não aprova; um gestor de outro cinema nem vê o pedido.
    expect((await http().post(api(`/admin/refunds/${pending.id}/decision`)).set(box.auth).send({ approve: true })).status).toBe(403);
    const other = await staff('MANAGER', (await scenario()).cinema.id);
    expect((await http().post(api(`/admin/refunds/${pending.id}/decision`)).set(other.auth).send({ approve: true })).status).toBe(404);

    const approved = await http().post(api(`/admin/refunds/${pending.id}/decision`)).set(manager.auth).send({ approve: true, note: 'Confirmado' });
    expect(approved.status).toBe(200);
    const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(order.status).toBe('REFUNDED');
    expect(await prisma.soldSeat.count({ where: { orderId } })).toBe(0);

    const detail = await http().get(api(`/admin/orders/${orderId}`)).set(manager.auth);
    expect(detail.body.audit.map((a: { action: string }) => a.action)).toEqual(expect.arrayContaining(['box-office.sale', 'refund.requested', 'refund.approved']));
  });

  it('RN-46: até ao limite a bilheteira reembolsa logo, com motivo', async () => {
    const s = await scenario();
    const box = await staff('BOX_OFFICE', s.cinema.id);
    const sale = await sell(box.token, s, s.seat(1, 2));
    const res = await http().post(api(`/admin/orders/${sale.body.order.id}/refund`)).set(box.auth).send({ reason: 'Avaria no projector' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('REFUNDED');
    expect((await prisma.order.findUniqueOrThrow({ where: { id: sale.body.order.id } })).cancelReason).toBe('Avaria no projector');
  });
});

// --- permissões ------------------------------------------------------------

describe('cinema de cada funcionário', () => {
  it('cap. 9.4: um gestor de outro cinema recebe 403/404', async () => {
    const a = await scenario();
    const b = await scenario();
    const boxA = await staff('BOX_OFFICE', a.cinema.id);
    const managerB = await staff('MANAGER', b.cinema.id);
    const sale = await sell(boxA.token, a, a.seat(1));
    const orderId = sale.body.order.id;

    expect((await http().get(api(`/admin/orders/${orderId}`)).set(managerB.auth)).status).toBe(404);
    expect((await http().post(api(`/admin/orders/${orderId}/refund`)).set(managerB.auth).send({ reason: 'teste' })).status).toBe(404);
    expect((await http().get(api(`/admin/dashboard?cinemaId=${a.cinema.id}`)).set(managerB.auth)).status).toBe(403);
    expect((await http().get(api(`/admin/reports/sales?cinemaId=${a.cinema.id}`)).set(managerB.auth)).status).toBe(403);
    expect((await http().get(api(`/admin/box-office/sessions/${a.session.id}/seats`)).set(managerB.auth)).status).toBe(404);
    expect((await http().get(api(`/admin/users/${boxA.user.id}`)).set(managerB.auth)).status).toBe(404);
    expect((await http().get(api(`/admin/box-office/orders/by-code/${sale.body.order.code}`)).set(managerB.auth)).status).toBe(404);

    // A pesquisa do gestor B não mostra o pedido de A.
    const list = await http().get(api(`/admin/orders?q=${sale.body.order.code}`)).set(managerB.auth);
    expect(list.body.total).toBe(0);
    // A bilheteira não vê relatórios nem funcionários.
    expect((await http().get(api('/admin/reports/sales')).set(boxA.auth)).status).toBe(403);
    expect((await http().get(api('/admin/users')).set(boxA.auth)).status).toBe(403);
  });

  it('cap. 1.3: o gestor só cria porteiros, bar e bilheteira do seu cinema; o PIN tem 6 dígitos', async () => {
    const s = await scenario();
    const manager = await staff('MANAGER', s.cinema.id);
    const admin = await staff('ADMIN', null);
    const base = { name: 'Novo', email: `${randomUUID()}@exemplo.ao` };

    const door = await http().post(api('/admin/users')).set(manager.auth).send({ ...base, role: 'STAFF_DOOR', pin: '246810' });
    expect(door.status).toBe(201);
    expect(door.body).toMatchObject({ role: 'STAFF_DOOR', hasPin: true, cinema: { id: s.cinema.id } });

    expect((await http().post(api('/admin/users')).set(manager.auth).send({ ...base, email: `${randomUUID()}@exemplo.ao`, role: 'MANAGER', password: 'palavra-passe-1' })).status).toBe(403);
    expect((await http().post(api('/admin/users')).set(manager.auth).send({ ...base, email: `${randomUUID()}@exemplo.ao`, role: 'STAFF_BAR', pin: '12345' })).status).toBe(400);
    expect((await http().post(api('/admin/users')).set(manager.auth).send({ ...base, email: `${randomUUID()}@exemplo.ao`, role: 'STAFF_BAR' })).body.code).toBe('PIN_REQUIRED');

    const boxOffice = await http().post(api('/admin/users')).set(admin.auth).send({ ...base, email: `${randomUUID()}@exemplo.ao`, role: 'BOX_OFFICE', cinemaId: s.cinema.id, password: 'palavra-passe-1' });
    expect(boxOffice.status).toBe(201);

    // Desactivar termina as sessões; fica na auditoria.
    const off = await http().post(api(`/admin/users/${door.body.id}/active`)).set(manager.auth).send({ active: false });
    expect(off.status).toBe(200);
    const audit = await http().get(api(`/admin/audit?entityId=${door.body.id}`)).set(manager.auth);
    expect(audit.body.items.map((i: { action: string }) => i.action)).toEqual(['user.deactivated', 'user.created']);
  });
});

// --- clientes --------------------------------------------------------------

describe('clientes', () => {
  it('bloquear um cliente termina a sessão e impede a entrada', async () => {
    const admin = await staff('ADMIN', null);
    const email = `${randomUUID()}@exemplo.ao`;
    const customer = await prisma.user.create({ data: { name: 'Cliente', email, role: 'CUSTOMER', passwordHash: await hashSecret('palavra-passe-1') } });
    const login = await http().post(api('/auth/login?audience=customer')).send({ email, password: 'palavra-passe-1' });
    expect(login.status).toBe(200);
    const cookie = login.headers['set-cookie'];

    const blocked = await http().post(api(`/admin/customers/${customer.id}/block`)).set(admin.auth).send({ reason: 'Fraude no pagamento' });
    expect(blocked.status).toBe(200);
    const refresh = await http().post(api('/auth/refresh?audience=customer')).set('Cookie', cookie);
    expect(refresh.status).toBeGreaterThanOrEqual(401);
    expect(refresh.status).toBeLessThan(404);
    const again = await http().post(api('/auth/login?audience=customer')).send({ email, password: 'palavra-passe-1' });
    expect(again.body.code).toBe('ACCOUNT_BLOCKED');

    const detail = await http().get(api(`/admin/customers/${customer.id}`)).set(admin.auth);
    expect(detail.body).toMatchObject({ blockReason: 'Fraude no pagamento', points: expect.objectContaining({ points: 0 }) });

    await http().post(api(`/admin/customers/${customer.id}/unblock`)).set(admin.auth).expect(200);
    expect((await http().post(api('/auth/login?audience=customer')).send({ email, password: 'palavra-passe-1' })).status).toBe(200);
  });

  it('o gestor só vê clientes com compras no seu cinema', async () => {
    const s = await scenario();
    const manager = await staff('MANAGER', s.cinema.id);
    const stranger = await prisma.user.create({ data: { name: 'Outro', email: `${randomUUID()}@exemplo.ao`, role: 'CUSTOMER' } });
    expect((await http().get(api(`/admin/customers/${stranger.id}`)).set(manager.auth)).status).toBe(404);
  });
});

// --- relatórios e auditoria -------------------------------------------------

describe('relatórios', () => {
  it('cap. 3.5: CSV de vendas por canal com totais certos (UTF-8 com BOM, separador ;)', async () => {
    const s = await scenario();
    const box = await staff('BOX_OFFICE', s.cinema.id);
    const manager = await staff('MANAGER', s.cinema.id);
    await sell(box.token, s, s.seat(1, 2)); // 7.000
    const child = await http().post(api('/admin/box-office/holds')).set(box.auth).send({ sessionId: s.session.id, seatIds: s.seat(5, 20) });
    const res = await http()
      .post(api('/admin/box-office/orders'))
      .set(box.auth)
      .send({ holdId: child.body.holdId, tickets: [{ seatId: s.seat(5)[0], type: 'CHILD' }, { seatId: s.seat(20)[0], type: 'NORMAL' }], snacks: [{ snackId: s.snack.id, quantity: 2 }], method: 'TPA' });
    expect(res.body.order.total).toBe(2500 + 7500 + 4000); // lugar VIP em sala normal: tabela VIP
    await onlinePaid(s, [10, 11]); // 7.000 + 200 de taxa

    const csv = await http().get(api('/admin/reports/sales?groupBy=channel&format=csv')).set(manager.auth).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    const body = csv.body as Buffer;
    expect([...body.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const lines = body.toString('utf8').slice(1).trim().split('\r\n').map((l) => l.split(';'));
    expect(lines[0]).toEqual(['Canal', 'Pedidos', 'Bilhetes', 'Bilhetes e snacks (Kz)', 'Descontos (Kz)', 'Taxas de serviço (Kz)', 'Receita (Kz)']);
    const row = (label: string) => lines.find((l) => l[0] === label)!;
    expect(row('Bilheteira')).toEqual(['Bilheteira', '2', '4', '21000', '0', '0', '21000']);
    expect(row('Online')).toEqual(['Online', '1', '2', '7000', '0', '200', '7200']);
    expect(row('Total')).toEqual(['Total', '3', '6', '28000', '0', '200', '28200']);

    const json = await http().get(api('/admin/reports/payments')).set(manager.auth);
    expect(json.body.totals).toMatchObject({ count: 3, amount: 28_200, refunded: 0, net: 28_200 });

    const pdf = await http().get(api('/admin/reports/occupancy?format=pdf')).set(manager.auth);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');

    const dash = await http().get(api('/admin/dashboard')).set(manager.auth);
    expect(dash.body.totals).toMatchObject({ revenue: 28_200, tickets: 6, orders: 3 });
    expect(dash.body.byChannel).toEqual([
      expect.objectContaining({ channel: 'ONLINE', revenue: 7200 }),
      expect.objectContaining({ channel: 'BOX_OFFICE', revenue: 21_000 }),
    ]);
    expect(dash.body.today.find((t: { id: string }) => t.id === s.session.id)).toMatchObject({ sold: 6, capacity: 20 });
  });

  it('cap. 12: a auditoria regista as acções da bilheteira e filtra por cinema', async () => {
    const a = await scenario();
    const b = await scenario();
    const boxA = await staff('BOX_OFFICE', a.cinema.id);
    const managerA = await staff('MANAGER', a.cinema.id);
    const managerB = await staff('MANAGER', b.cinema.id);
    const sale = await sell(boxA.token, a, a.seat(1));
    await http().get(api(`/admin/box-office/orders/${sale.body.order.id}/ticket.pdf`)).set(boxA.auth).expect(200);

    const mine = await http().get(api(`/admin/audit?entityId=${sale.body.order.id}`)).set(managerA.auth);
    expect(mine.body.items.map((i: { action: string }) => i.action)).toEqual(['ticket.printed', 'box-office.sale']);
    expect(mine.body.items[1].actor).toMatchObject({ id: boxA.user.id, role: 'BOX_OFFICE' });
    const theirs = await http().get(api(`/admin/audit?entityId=${sale.body.order.id}`)).set(managerB.auth);
    expect(theirs.body.total).toBe(0);
  });
});
