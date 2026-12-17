import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { Role, TicketType } from '@prisma/client';
import { io } from 'socket.io-client';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { hashSecret } from '../src/auth/password.js';
import { signAccess } from '../src/auth/tokens.js';
import { MINUTE_MS } from '../src/common/luanda.js';
import { PrismaService } from '../src/infra/prisma.service.js';
import { RedisService } from '../src/infra/redis.service.js';
import { JobsService } from '../src/jobs/jobs.service.js';
import { OrdersService, ticketTokenFor } from '../src/orders/orders.service.js';
import { PaymentsService } from '../src/payments/payments.service.js';
import { SeatsService } from '../src/seats/seats.service.js';
import { setupApp } from '../src/setup.js';
import { sha256 } from '../src/staff/offline.service.js';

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

// O limite por IP é partilhado por todos os testes (mesmo IP); começa cada teste do zero.
afterEach(async () => {
  const keys = await app.get(RedisService).client.keys('rate:*');
  if (keys.length) await app.get(RedisService).client.del(keys);
});

// --- cenário ---------------------------------------------------------------

/** Cinema com duas salas (fila A de 8 lugares, A7 VIP), um filme M/16 e um snack. */
async function scenario({ ageRating = 16 } = {}) {
  const validFrom = new Date('2026-01-01');
  const room = (name: string) => ({
    name,
    formats: ['F2D' as const],
    seats: {
      create: Array.from({ length: 8 }, (_, i) => ({ row: 'A', number: i + 1, x: i + 1, y: 0, kind: i === 6 ? ('VIP' as const) : ('STANDARD' as const) })),
    },
  });
  const cinema = await prisma.cinema.create({
    data: {
      name: `Cinema ${randomUUID().slice(0, 4)}`,
      address: 'Rua',
      city: 'Luanda',
      snacks: { create: { name: 'Pipoca', price: 2000 } },
      priceRules: {
        create: (['NORMAL', 'STUDENT', 'CHILD', 'SENIOR'] as const).flatMap((ticketType) => [
          { format: 'F2D' as const, ticketType, amount: 3500, validFrom },
          { format: 'VIP' as const, ticketType, amount: 7500, validFrom },
        ]),
      },
      rooms: { create: [room('Sala 1'), room('Sala 2')] },
    },
    include: { rooms: { include: { seats: { orderBy: { number: 'asc' } } }, orderBy: { name: 'asc' } }, snacks: true },
  });
  // A venda online exige uma sessão futura; depois de pago, a sessão é posta à hora do teste.
  const startsAt = new Date(Date.now() + 300 * MINUTE_MS);
  const session = await prisma.session.create({
    data: {
      startsAt,
      endsAt: new Date(startsAt.getTime() + 120 * MINUTE_MS),
      format: 'F2D',
      status: 'PUBLISHED',
      room: { connect: { id: cinema.rooms[0].id } },
      movie: { create: { title: 'Filme de Teste', slug: randomUUID(), synopsis: '', durationMin: 100, ageRating, language: 'PT', posterUrl: '', releaseDate: validFrom } },
    },
  });
  const seatIds = cinema.rooms[0].seats.map((s) => s.id);
  return { cinema, session, rooms: cinema.rooms, snack: cinema.snacks[0], seat: (...n: number[]) => n.map((i) => seatIds[i - 1]) };
}
type Scenario = Awaited<ReturnType<typeof scenario>>;

/** Pedido pago e emitido, como na compra online (ver purchase.e2e-spec.ts). */
async function paidOrder(s: Scenario, numbers: number[], extra: { snacks?: number; types?: TicketType[]; userId?: string } = {}) {
  const device = randomUUID();
  const hold = await seats.createHold(s.session.id, s.seat(...numbers), device, false);
  const created = await orders.create(
    {
      holdId: hold.holdId,
      tickets: hold.seatIds.map((seatId, i) => ({ seatId, type: extra.types?.[i] ?? ('NORMAL' as const) })),
      snacks: extra.snacks ? [{ snackId: s.snack.id, quantity: extra.snacks }] : [],
      acceptTerms: true,
      email: `${randomUUID()}@exemplo.ao`,
      phone: `+2449${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
    },
    device,
    extra.userId,
  );
  const payment = await payments.start(created.id, { method: 'MULTICAIXA_EXPRESS', phone: '+244923456789' }, randomUUID());
  await payments.succeed(payment.id);
  await jobs.issueTicket(created.id);
  const details = await orders.findDetails(created.id);
  expect(details.status).toBe('ISSUED');
  return { id: created.id, code: details.code, token: ticketTokenFor(details), items: details.items };
}

/** Põe a sessão a começar daqui a `minutes` minutos (negativo: já começou). */
const startIn = (s: Scenario, minutes: number) => {
  const startsAt = new Date(Date.now() + minutes * MINUTE_MS);
  return prisma.session.update({ where: { id: s.session.id }, data: { startsAt, endsAt: new Date(startsAt.getTime() + 120 * MINUTE_MS) } });
};

async function staff(cinemaId: string, role: Role, post = 'Entrada', roomId: string | null = null) {
  const user = await prisma.user.create({
    data: { name: `Funcionário ${role}`, email: `${randomUUID()}@zap.ao`, role, cinemaId, pinHash: await hashSecret('123456') },
  });
  const token = await signAccess({ id: user.id, role, cinemaId, post, roomId, audience: 'staff' });
  const http = () => request(app.getHttpServer());
  const auth = { Authorization: `Bearer ${token}` };
  return {
    user,
    token,
    scan: (body: object) => http().post('/api/v1/staff/scan').set(auth).send(body),
    admit: (orderId: string, itemIds: string[]) => http().post('/api/v1/staff/admissions').set(auth).send({ orderId, itemIds }),
    deliver: (orderId: string, snackIds?: string[]) => http().post('/api/v1/staff/snacks/deliver').set(auth).send({ orderId, snackIds }),
    get: (path: string) => http().get(`/api/v1/staff/${path}`).set(auth),
    sync: (scans: object[]) => http().post('/api/v1/staff/offline-sync').set(auth).send({ scans }),
  };
}

/** Troca um carácter do token por outro do alfabeto base64url. */
const tamper = (token: string, at: number) => {
  const c = token[at];
  return `${token.slice(0, at)}${c === 'A' ? 'B' : 'A'}${token.slice(at + 1)}`;
};

// --- leitura ---------------------------------------------------------------

describe('POST /staff/scan', () => {
  it('cap. 5.3: bilhete válido com filme, sala, lugares, tipos, snacks e avisos (RN-21)', async () => {
    const s = await scenario();
    const order = await paidOrder(s, [6, 7], { snacks: 2, types: ['STUDENT', 'NORMAL'] });
    await startIn(s, 20);
    const door = await staff(s.cinema.id, 'STAFF_DOOR', 'Entrada Sala 1', s.rooms[0].id);

    const res = await door.scan({ token: order.token }).expect(200);
    expect(res.body).toMatchObject({
      result: 'VALID',
      title: 'Válido',
      order: { id: order.id, code: order.code },
      movie: { title: 'Filme de Teste', ageRating: 16 },
      session: { room: 'Sala 1' },
      items: [
        { seat: 'A6', seatKind: 'STANDARD', admittedAt: null },
        { seat: 'A7', seatKind: 'VIP', admittedAt: null },
      ],
      snacks: [{ name: 'Pipoca', quantity: 2, deliveredAt: null }],
      counters: { sold: 2, admitted: 0 },
    });
    expect(res.body.items.map((i: { ticketType: string }) => i.ticketType).sort()).toEqual(['NORMAL', 'STUDENT']);
    expect(res.body.warnings.map((w: { code: string }) => w.code)).toEqual(['STUDENT', 'AGE_RATING']);
    // O código manual (ou um leitor USB que escreve o código) dá o mesmo resultado.
    expect((await door.scan({ code: order.code.toLowerCase().replace('-', ' ') }).expect(200)).body.result).toBe('VALID');
    expect(await prisma.scan.count({ where: { orderId: order.id, result: 'VALID' } })).toBe(2);
  });

  it('cap. 14: um QR alterado num único carácter é recusado e fica registado', async () => {
    const s = await scenario();
    const order = await paidOrder(s, [1]);
    await startIn(s, 0);
    const door = await staff(s.cinema.id, 'STAFF_DOOR');
    const [, payload] = order.token.split('.');
    for (const at of [5, 4 + Math.floor(payload.length / 2), order.token.length - 1]) {
      const res = await door.scan({ token: tamper(order.token, at) }).expect(200);
      expect(res.body).toMatchObject({ result: 'INVALID_SIGNATURE', reason: 'BAD_SIGNATURE', order: null });
    }
    expect((await door.scan({ code: 'ZC-ZZZZZZ' }).expect(200)).body).toMatchObject({ result: 'INVALID_SIGNATURE', reason: 'UNKNOWN_CODE' });
    expect(await prisma.scan.count({ where: { staffId: door.user.id, result: 'INVALID_SIGNATURE' } })).toBe(4);
  });

  it('RN-52: depois de uma troca, o QR antigo é recusado e o novo funciona', async () => {
    const s = await scenario();
    const order = await paidOrder(s, [1, 2]);
    await startIn(s, 0);
    await prisma.order.update({ where: { id: order.id }, data: { qrVersion: { increment: 1 } } });
    const door = await staff(s.cinema.id, 'STAFF_DOOR');
    expect((await door.scan({ token: order.token }).expect(200)).body).toMatchObject({ result: 'INVALID_SIGNATURE', reason: 'OLD_VERSION', title: 'QR substituído' });
    const fresh = ticketTokenFor(await orders.findDetails(order.id));
    expect((await door.scan({ token: fresh }).expect(200)).body.result).toBe('VALID');
  });

  it('RN-53: fora do horário, com a hora a que abre', async () => {
    const s = await scenario();
    const order = await paidOrder(s, [1]);
    const door = await staff(s.cinema.id, 'STAFF_DOOR');
    const sessionAt = await startIn(s, 90);
    const early = (await door.scan({ token: order.token }).expect(200)).body;
    const opens = new Intl.DateTimeFormat('pt-PT', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Luanda' }).format(new Date(sessionAt.startsAt.getTime() - 60 * MINUTE_MS));
    expect(early).toMatchObject({ result: 'OUT_OF_WINDOW', reason: 'TOO_EARLY' });
    expect(early.detail).toContain(`Entrada a partir das ${opens}`);
    await startIn(s, -31);
    expect((await door.scan({ token: order.token }).expect(200)).body).toMatchObject({ result: 'OUT_OF_WINDOW', title: 'A sessão começou há mais de 30 min' });
    await door.admit(order.id, order.items.map((i) => i.id)).expect(422);
  });

  it('RN-56: bilhete de outro cinema não entra e não mostra o pedido', async () => {
    const s = await scenario();
    const other = await scenario();
    const order = await paidOrder(s, [1]);
    await startIn(s, 0);
    const door = await staff(other.cinema.id, 'STAFF_DOOR');
    const res = await door.scan({ token: order.token }).expect(200);
    expect(res.body).toMatchObject({ result: 'WRONG_SESSION', reason: 'OTHER_CINEMA', order: null, session: { cinema: s.cinema.name } });
    expect(res.body.items).toBeUndefined();
    await door.admit(order.id, order.items.map((i) => i.id)).expect(403);
  });

  it('RN-56: sala errada indica a sala e a hora correctas', async () => {
    const s = await scenario();
    const order = await paidOrder(s, [1]);
    await startIn(s, 0);
    const door = await staff(s.cinema.id, 'STAFF_DOOR', 'Entrada Sala 2', s.rooms[1].id);
    const res = await door.scan({ token: order.token }).expect(200);
    expect(res.body).toMatchObject({ result: 'WRONG_ROOM', title: 'Sala errada' });
    expect(res.body.detail).toMatch(/^O bilhete é da Sala 1, às \d\d:\d\d\.$/);
    await door.admit(order.id, order.items.map((i) => i.id)).expect(422);
  });

  it('reservas por pagar e pedidos cancelados não entram (motivo e data)', async () => {
    const s = await scenario();
    const order = await paidOrder(s, [1]);
    await startIn(s, 0);
    await prisma.order.update({ where: { id: order.id }, data: { status: 'CANCELLED', cancelReason: 'Pedido do cliente', cancelledAt: new Date(), qrVersion: { increment: 1 } } });
    const door = await staff(s.cinema.id, 'STAFF_DOOR');
    const res = await door.scan({ token: order.token }).expect(200);
    expect(res.body).toMatchObject({ result: 'CANCELLED', reason: 'CANCELLED' });
    expect(res.body.detail).toMatch(/^Pedido do cliente\. Cancelado em /);
    await prisma.order.update({ where: { id: order.id }, data: { status: 'AWAITING_PAYMENT' } });
    expect((await door.scan({ code: order.code }).expect(200)).body).toMatchObject({ result: 'CANCELLED', reason: 'NOT_PAID' });
  });

  it('sem sessão de funcionário ou com sessão do site: recusado', async () => {
    await request(app.getHttpServer()).post('/api/v1/staff/scan').send({ code: 'ZC-AAAAAA' }).expect(401);
    const s = await scenario();
    const token = await signAccess({ id: 'x', role: 'CUSTOMER', cinemaId: null, audience: 'customer' });
    await request(app.getHttpServer()).post('/api/v1/staff/scan').set('Authorization', `Bearer ${token}`).send({ code: 'ZC-AAAAAA' }).expect(403);
    const bar = await staff(s.cinema.id, 'STAFF_BAR', 'Bar');
    await bar.admit('x', ['y']).expect(403); // cap. 1.3: o Bar não confirma entradas
  });
});

// --- entradas --------------------------------------------------------------

describe('POST /staff/admissions', () => {
  it('RN-54/RN-55: entrada parcial, depois o resto; a seguir "Já utilizado" com hora, posto e funcionário', async () => {
    const s = await scenario();
    const order = await paidOrder(s, [1, 2, 3]);
    await startIn(s, 10);
    const door = await staff(s.cinema.id, 'STAFF_DOOR', 'Entrada Sala 1', s.rooms[0].id);
    const [a, b, c] = (await door.scan({ token: order.token })).body.items as { id: string }[];

    const first = await door.admit(order.id, [a.id, b.id]).expect(200);
    expect(first.body).toMatchObject({ admitted: 2, counters: { sold: 3, admitted: 2 } });
    const partial = (await door.scan({ token: order.token }).expect(200)).body;
    expect(partial).toMatchObject({ result: 'VALID', reason: 'PARTIAL' });
    expect(partial.items.filter((i: { admittedAt: string | null }) => !i.admittedAt).map((i: { id: string }) => i.id)).toEqual([c.id]);
    // Os mesmos lugares não entram duas vezes.
    expect((await door.admit(order.id, [b.id]).expect(409)).body.code).toBe('ALREADY_USED');

    await door.admit(order.id, [c.id]).expect(200);
    const used = (await door.scan({ token: order.token }).expect(200)).body;
    expect(used).toMatchObject({ result: 'ALREADY_USED', title: 'Já utilizado', firstAdmission: { post: 'Entrada Sala 1', staff: 'Funcionário STAFF_DOOR' } });
    expect(used.detail).toMatch(/^Entrou às \d\d:\d\d · Entrada Sala 1 · Funcionário STAFF_DOOR$/);
    expect(await prisma.auditLog.count({ where: { entityId: order.id, action: 'admission.recorded' } })).toBe(2);
  });

  it('RN-54: dois postos ao mesmo tempo com o mesmo lugar, só um ganha', async () => {
    const s = await scenario();
    const order = await paidOrder(s, [1, 2]);
    await startIn(s, 0);
    const posts = await Promise.all([staff(s.cinema.id, 'STAFF_DOOR', 'Entrada A'), staff(s.cinema.id, 'STAFF_DOOR', 'Entrada B')]);
    const ids = order.items.map((i) => i.id);
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => posts[i % 2].admit(order.id, ids)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(9);
    expect(await prisma.orderItem.count({ where: { orderId: order.id, admittedAt: { not: null } } })).toBe(2);
    expect(await prisma.scan.count({ where: { orderId: order.id, admitted: { gt: 0 } } })).toBe(1);
  });

  it('RN-70: os pontos Cinema Fã são creditados uma só vez, na primeira entrada', async () => {
    const s = await scenario();
    const customer = await prisma.user.create({ data: { name: 'Cliente', email: `${randomUUID()}@exemplo.ao`, role: 'CUSTOMER' } });
    const order = await paidOrder(s, [1, 2], { userId: customer.id });
    await startIn(s, 0);
    const door = await staff(s.cinema.id, 'STAFF_DOOR');
    const [a, b] = order.items.map((i) => i.id);
    const first = await door.admit(order.id, [a]).expect(200);
    expect(first.body.pointsEarned).toBe(70); // 7.000 Kz sem a taxa de serviço
    expect((await door.admit(order.id, [b]).expect(200)).body.pointsEarned).toBe(0);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: customer.id } })).points).toBe(70);
    expect(await prisma.pointsLedger.count({ where: { orderId: order.id, reason: 'EARN' } })).toBe(1);
  });

  it('cap. 9.5: admission.recorded com os contadores chega ao canal staff:{cinemaId}', async () => {
    const s = await scenario();
    const order = await paidOrder(s, [1, 2]);
    await startIn(s, 0);
    const door = await staff(s.cinema.id, 'STAFF_DOOR', 'Entrada Sala 1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    const socket = io(`http://127.0.0.1:${port}`, { transports: ['websocket'] });
    try {
      expect(await socket.emitWithAck('cinema.join', { scope: 'staff', token: door.token })).toMatchObject({ ok: true, room: `staff:${s.cinema.id}` });
      const event = new Promise((resolve) => socket.on('admission.recorded', resolve));
      await door.admit(order.id, [order.items[0].id]).expect(200);
      expect(await event).toEqual({ sessionId: s.session.id, sold: 2, admitted: 1, post: 'Entrada Sala 1' });
    } finally {
      socket.close();
    }
  });
});

// --- bar -------------------------------------------------------------------

describe('POST /staff/snacks/deliver', () => {
  it('RN-57: o bar entrega uma vez, sem consumir a entrada na sala', async () => {
    const s = await scenario();
    const order = await paidOrder(s, [1, 2], { snacks: 3 });
    await startIn(s, 15);
    const bar = await staff(s.cinema.id, 'STAFF_BAR', 'Bar');
    const read = (await bar.scan({ token: order.token }).expect(200)).body;
    expect(read).toMatchObject({ kind: 'BAR', result: 'VALID', title: 'Snacks por entregar', snacks: [{ quantity: 3, deliveredAt: null }] });

    await bar.deliver(order.id).expect(200);
    expect((await bar.deliver(order.id).expect(409)).body.code).toBe('ALREADY_USED');
    const again = (await bar.scan({ token: order.token }).expect(200)).body;
    expect(again).toMatchObject({ result: 'ALREADY_USED', title: 'Snacks já entregues' });
    expect(again.detail).toMatch(/^Entregues às \d\d:\d\d · Bar · Funcionário STAFF_BAR$/);

    // A entrada na sala continua por usar.
    const door = await staff(s.cinema.id, 'STAFF_DOOR');
    expect((await door.scan({ token: order.token }).expect(200)).body).toMatchObject({ kind: 'DOOR', result: 'VALID', reason: 'OK' });
    expect(await prisma.orderItem.count({ where: { orderId: order.id, admittedAt: { not: null } } })).toBe(0);
    await door.deliver(order.id).expect(403);
  });
});

// --- dia e modo sem internet -----------------------------------------------

describe('sessões do dia e modo sem internet (RN-58)', () => {
  it('GET /staff/sessions/today com vendidos e entradas, filtrado pela sala do posto', async () => {
    const s = await scenario();
    const order = await paidOrder(s, [1, 2]);
    await startIn(s, 5);
    const door = await staff(s.cinema.id, 'STAFF_DOOR', 'Entrada Sala 1', s.rooms[0].id);
    await door.admit(order.id, [order.items[0].id]).expect(200);
    const today = (await door.get('sessions/today').expect(200)).body;
    expect(today).toEqual([expect.objectContaining({ id: s.session.id, sold: 2, admitted: 1, capacity: 8, room: { id: s.rooms[0].id, name: 'Sala 1' } })]);
    const other = await staff(s.cinema.id, 'STAFF_DOOR', 'Entrada Sala 2', s.rooms[1].id);
    expect((await other.get('sessions/today').expect(200)).body).toEqual([]);
    expect((await other.get('sessions/today?all=true').expect(200)).body).toHaveLength(1);
  });

  it('o pacote do dia tem os hashes dos QR e não tem a chave nem dados pessoais', async () => {
    const s = await scenario();
    const order = await paidOrder(s, [1, 2], { snacks: 1 });
    await startIn(s, 30);
    const door = await staff(s.cinema.id, 'STAFF_DOOR');
    const pack = (await door.get('offline-pack').expect(200)).body;
    const entry = pack.orders.find((o: { id: string }) => o.id === order.id);
    expect(entry).toMatchObject({ hash: sha256(order.token), codeHash: sha256(order.code), status: 'ISSUED', items: [{ seat: 'A1' }, { seat: 'A2' }] });
    const text = JSON.stringify(pack);
    expect(text).not.toContain(process.env.TICKET_SIGNING_SECRET!);
    expect(text).not.toContain('@exemplo.ao');
    expect(text).not.toContain(order.code);
    // Um carácter alterado já não corresponde a nenhum hash.
    expect(pack.orders.some((o: { hash: string }) => o.hash === sha256(tamper(order.token, 10)))).toBe(false);
  });

  it('a sincronização é idempotente e marca conflito quando o mesmo lugar entrou em dois postos', async () => {
    const s = await scenario();
    const order = await paidOrder(s, [1, 2]);
    await startIn(s, 0);
    const a = await staff(s.cinema.id, 'STAFF_DOOR', 'Entrada A');
    const b = await staff(s.cinema.id, 'STAFF_DOOR', 'Entrada B');
    const ids = order.items.map((i) => i.id);
    const scanA = { clientId: randomUUID(), kind: 'DOOR', result: 'VALID', scannedAt: new Date(Date.now() - 5 * MINUTE_MS).toISOString(), orderId: order.id, itemIds: ids };
    const invalid = { clientId: randomUUID(), kind: 'DOOR', result: 'INVALID_SIGNATURE', scannedAt: new Date().toISOString() };

    const first = (await a.sync([scanA, invalid]).expect(200)).body;
    expect(first.results).toEqual([
      expect.objectContaining({ clientId: scanA.clientId, status: 'applied', admitted: 2 }),
      expect.objectContaining({ clientId: invalid.clientId, status: 'recorded' }),
    ]);
    // Repetir (ex.: a resposta perdeu-se) não muda nada.
    const again = (await a.sync([scanA, invalid]).expect(200)).body;
    expect(again.results.map((r: { status: string }) => r.status)).toEqual(['duplicate', 'duplicate']);
    expect(await prisma.scan.count({ where: { clientId: { in: [scanA.clientId, invalid.clientId] } } })).toBe(2);
    const item = await prisma.orderItem.findFirstOrThrow({ where: { id: ids[0] } });
    expect(item.admittedAt?.toISOString()).toBe(scanA.scannedAt);

    // O posto B, também sem rede, deixou entrar o mesmo bilhete.
    const scanB = { ...scanA, clientId: randomUUID(), scannedAt: new Date(Date.now() - 2 * MINUTE_MS).toISOString() };
    const conflict = (await b.sync([scanB]).expect(200)).body;
    expect(conflict).toMatchObject({ conflicts: 1, results: [{ status: 'conflict', admitted: 0 }] });
    expect(await prisma.orderItem.count({ where: { orderId: order.id, admittedBy: a.user.id } })).toBe(2);

    // Duas sincronizações iguais ao mesmo tempo: uma só leitura gravada.
    const twin = { ...invalid, clientId: randomUUID() };
    await Promise.all([a.sync([twin]), a.sync([twin])]);
    expect(await prisma.scan.count({ where: { clientId: twin.clientId } })).toBe(1);

    // Relatório para o gestor.
    const manager = await staff(s.cinema.id, 'MANAGER', 'Gestão');
    const report = (await manager.get('conflicts').expect(200)).body;
    expect(report).toEqual([
      expect.objectContaining({ post: 'Entrada B', order: expect.objectContaining({ code: order.code, seats: ['A1', 'A2'] }), admissions: [expect.objectContaining({ post: 'Entrada A', offline: true, admitted: 2 })] }),
    ]);
    await a.get('conflicts').expect(403);
  });

  it('RN-70 offline: os pontos são creditados ao sincronizar a primeira entrada', async () => {
    const s = await scenario();
    const customer = await prisma.user.create({ data: { name: 'Cliente', email: `${randomUUID()}@exemplo.ao`, role: 'CUSTOMER' } });
    const order = await paidOrder(s, [1], { userId: customer.id });
    await startIn(s, 0);
    const door = await staff(s.cinema.id, 'STAFF_DOOR');
    await door.sync([{ clientId: randomUUID(), kind: 'DOOR', result: 'VALID', scannedAt: new Date().toISOString(), orderId: order.id, itemIds: [order.items[0].id] }]).expect(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: customer.id } })).points).toBe(35);
  });
});

// --- sessão de trabalho ----------------------------------------------------

describe('sessão de trabalho do /staff', () => {
  it('entra com PIN e muda de posto sem voltar a pedir o PIN', async () => {
    const s = await scenario();
    const door = await staff(s.cinema.id, 'STAFF_DOOR');
    const agent = request.agent(app.getHttpServer());
    const login = await agent.post('/api/v1/staff/login').send({ email: door.user.email, pin: '123456', post: 'Entrada' }).expect(200);
    expect(login.body.user).toMatchObject({ post: 'Entrada', roomId: null, cinemaId: s.cinema.id });
    const rooms = (await agent.get('/api/v1/staff/rooms').set('Authorization', `Bearer ${login.body.accessToken}`).expect(200)).body;
    expect(rooms.map((r: { name: string }) => r.name)).toEqual(['Sala 1', 'Sala 2']);

    const changed = await agent
      .post('/api/v1/auth/staff/post')
      .set('Authorization', `Bearer ${login.body.accessToken}`)
      .send({ post: 'Entrada Sala 2', roomId: rooms[1].id })
      .expect(200);
    expect(changed.body.user).toMatchObject({ post: 'Entrada Sala 2', roomId: rooms[1].id });
    const refreshed = await agent.post('/api/v1/auth/refresh?audience=staff').expect(200);
    expect(refreshed.body.user).toMatchObject({ post: 'Entrada Sala 2', roomId: rooms[1].id });

    const other = await scenario();
    await agent
      .post('/api/v1/auth/staff/post')
      .set('Authorization', `Bearer ${refreshed.body.accessToken}`)
      .send({ post: 'Entrada', roomId: other.rooms[0].id })
      .expect(422);
  });
});
