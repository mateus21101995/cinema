import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { Format, Role } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import type { Audience } from '../src/auth/principal.js';
import { signAccess } from '../src/auth/tokens.js';
import { fromLuanda, luandaDay, MINUTE_MS } from '../src/common/luanda.js';
import { PrismaService } from '../src/infra/prisma.service.js';
import { SettingsService } from '../src/infra/settings.service.js';
import { OrdersService } from '../src/orders/orders.service.js';
import { PaymentsService } from '../src/payments/payments.service.js';
import { SeatsService } from '../src/seats/seats.service.js';
import { setupApp } from '../src/setup.js';

// Imagens enviadas nos testes vão para uma pasta temporária, não para api/uploads.
process.env.UPLOAD_DIR = join(tmpdir(), `zap-uploads-${randomUUID()}`);

let app: NestExpressApplication;
let prisma: PrismaService;
let seats: SeatsService;
let orders: OrdersService;
let payments: PaymentsService;

const DAY = 24 * 60 * MINUTE_MS;
const validFrom = new Date('2026-01-01');

/** Dois cinemas (A e B), cada um com uma sala 2D de 8 lugares; contas de todos os perfis. */
let A: Awaited<ReturnType<typeof cinema>>;
let B: Awaited<ReturnType<typeof cinema>>;
let movie: { id: string; title: string; durationMin: number };
const tokens: Record<string, string> = {};

async function cinema(name: string) {
  return prisma.cinema.create({
    data: {
      name,
      address: 'Rua',
      city: 'Luanda',
      priceRules: {
        create: [
          { format: 'F2D', ticketType: 'NORMAL', amount: 3500, validFrom },
          { format: 'VIP', ticketType: 'NORMAL', amount: 7500, validFrom },
        ],
      },
      rooms: {
        create: {
          name: 'Sala 1',
          formats: ['F2D'],
          seats: { create: Array.from({ length: 8 }, (_, i) => ({ row: 'A', number: i + 1, x: i, y: 0 })) },
        },
      },
    },
    include: { rooms: { include: { seats: { orderBy: { number: 'asc' } } } } },
  });
}

async function user(role: Role, cinemaId: string | null, audience: Audience = 'backoffice') {
  const u = await prisma.user.create({ data: { name: role, email: `${randomUUID()}@exemplo.ao`, role, cinemaId } });
  return signAccess({ id: u.id, role, cinemaId, audience });
}

beforeAll(async () => {
  const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = setupApp(module.createNestApplication<NestExpressApplication>({ rawBody: true }));
  await app.listen(0);
  prisma = app.get(PrismaService);
  seats = app.get(SeatsService);
  orders = app.get(OrdersService);
  payments = app.get(PaymentsService);

  A = await cinema(`A ${randomUUID().slice(0, 6)}`);
  B = await cinema(`B ${randomUUID().slice(0, 6)}`);
  movie = await prisma.movie.create({
    data: { title: 'Filme Teste', slug: randomUUID(), synopsis: '', durationMin: 100, ageRating: 12, language: 'PT', posterUrl: '/p.svg', releaseDate: validFrom },
  });
  tokens.admin = await user('ADMIN', null);
  tokens.managerA = await user('MANAGER', A.id);
  tokens.managerB = await user('MANAGER', B.id);
  tokens.boxOffice = await user('BOX_OFFICE', A.id);
  tokens.customer = await user('CUSTOMER', null, 'customer');
});

afterAll(() => app?.close());

afterEach(async () => {
  await prisma.setting.deleteMany();
  app.get(SettingsService).invalidate();
});

// --- ajudas ----------------------------------------------------------------

const http = (method: 'get' | 'post' | 'patch' | 'put' | 'delete', path: string, who: string, body?: object) => {
  const req = request(app.getHttpServer())[method](`/api/v1${path}`).set('Authorization', `Bearer ${tokens[who]}`);
  return body ? req.send(body) : req;
};

/** Dia de Luanda daqui a `days` dias. */
const day = (days: number) => luandaDay(new Date(Date.now() + days * DAY));
let nextDay = 3;
/** Cada teste usa dias diferentes para as sessões não chocarem entre testes. */
const freshDay = () => day(nextDay++);

async function session(room = A.rooms[0], startsAt = fromLuanda(freshDay(), '19:00'), format: Format = 'F2D') {
  return prisma.session.create({
    data: { movieId: movie.id, roomId: room.id, format, startsAt, endsAt: new Date(startsAt.getTime() + 120 * MINUTE_MS), status: 'PUBLISHED' },
  });
}

/** Pedido criado como no site; com `paid`, pago e emitido. */
async function order(sessionId: string, seatIds: string[], paid: boolean) {
  const device = randomUUID();
  const hold = await seats.createHold(sessionId, seatIds, device, false);
  const created = await orders.create(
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
  if (paid) {
    const payment = await payments.start(created.id, { method: 'MULTICAIXA_EXPRESS', phone: '+244923456789' }, randomUUID());
    expect(await payments.succeed(payment.id)).toBe('SOLD');
  }
  return created;
}

const seatsOf = (c: typeof A, ...n: number[]) => n.map((i) => c.rooms[0].seats[i - 1].id);
const audits = (action: string, entityId?: string) => prisma.auditLog.findMany({ where: { action, entityId } });

// --- permissões ------------------------------------------------------------

describe('permissões por perfil e por cinema', () => {
  it('bilheteira e clientes não gerem a programação', async () => {
    expect((await http('get', '/admin/sessions', 'boxOffice')).status).toBe(403);
    expect((await http('get', '/admin/movies', 'customer')).status).toBe(403);
    expect((await http('get', '/admin/movies', 'managerA')).status).toBe(200);
    expect((await http('post', '/admin/movies', 'managerA', { title: 'X' })).status).toBe(403);
    expect((await http('get', '/admin/settings', 'managerA')).status).toBe(403);
    expect((await http('post', '/admin/cinemas', 'managerA', { name: 'Novo', address: 'Rua', city: 'Luanda' })).status).toBe(403);
  });

  it('gestor de outro cinema recebe 403/404', async () => {
    const room = A.rooms[0];
    expect((await http('get', `/admin/rooms/${room.id}`, 'managerB')).status).toBe(404);
    expect((await http('put', `/admin/rooms/${room.id}/layout`, 'managerB', { seats: [] })).status).toBe(404);
    expect((await http('get', `/admin/sessions?cinemaId=${A.id}`, 'managerB')).status).toBe(403);
    const create = await http('post', '/admin/sessions', 'managerB', { movieId: movie.id, roomId: room.id, format: 'F2D', startsAt: `${freshDay()}T19:00` });
    expect(create.status).toBe(404);
    const s = await session();
    expect((await http('post', `/admin/sessions/${s.id}/cancel`, 'managerB', { reason: 'Avaria' })).status).toBe(404);
    expect((await http('post', '/admin/prices', 'managerB', { cinemaId: A.id, format: 'F2D', ticketType: 'NORMAL', amount: 1 })).status).toBe(403);
    expect((await http('post', '/admin/snacks', 'managerB', { cinemaId: A.id, name: 'Água', price: 500 })).status).toBe(403);

    // A lista de sessões do gestor só tem o seu cinema.
    const list = await http('get', '/admin/sessions', 'managerB');
    expect(list.status).toBe(200);
    expect(list.body.items.every((x: { cinema: { id: string } }) => x.cinema.id === B.id)).toBe(true);
  });

  it('o gestor gere as salas do seu cinema', async () => {
    const res = await http('post', '/admin/rooms', 'managerA', { cinemaId: A.id, name: `Sala ${randomUUID().slice(0, 4)}`, formats: ['F2D', 'F3D'], grid: { rows: 3, perRow: 6, aisleAfter: [3] } });
    expect(res.status).toBe(201);
    const room = await http('get', `/admin/rooms/${res.body.id}`, 'managerA');
    expect(room.body.seats).toHaveLength(18);
    expect((await http('post', '/admin/rooms', 'managerA', { cinemaId: B.id, name: 'X', formats: ['F2D'] })).status).toBe(403);
    expect(await audits('room.create', res.body.id)).toHaveLength(1);
  });
});

// --- sessões ---------------------------------------------------------------

describe('sessões', () => {
  it('RN-01: a sala tem de suportar o formato', async () => {
    const res = await http('post', '/admin/sessions', 'managerA', { movieId: movie.id, roomId: A.rooms[0].id, format: 'F3D', startsAt: `${freshDay()}T19:00` });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('FORMAT_NOT_SUPPORTED');
  });

  it('RN-02: sem sobreposição, com 20 minutos de limpeza', async () => {
    const d = freshDay();
    const body = (time: string) => ({ movieId: movie.id, roomId: A.rooms[0].id, format: 'F2D', startsAt: `${d}T${time}` });
    const first = await http('post', '/admin/sessions', 'managerA', body('19:00'));
    expect(first.status).toBe(201);
    expect(first.body.status).toBe('DRAFT'); // RN-05
    // Filme de 100 min + 20 de limpeza: a sala fica livre às 21:00.
    const clash = await http('post', '/admin/sessions', 'managerA', body('20:50'));
    expect(clash.status).toBe(409);
    expect(clash.body.code).toBe('SESSION_CONFLICT');
    expect(clash.body.details.conflicts[0].with.id).toBe(first.body.id);
    expect((await http('post', '/admin/sessions', 'managerA', body('21:00'))).status).toBe(201);
    expect((await http('post', '/admin/sessions', 'managerA', body('17:00'))).status).toBe(201);
    expect(await audits('session.create', first.body.id)).toHaveLength(1);
  });

  it('série: todos os dias às 19:00 durante 2 semanas, com conflitos mostrados', async () => {
    const from = day(40);
    const to = day(53);
    const existing = await session(A.rooms[0], fromLuanda(day(42), '20:00'));
    const body = { movieId: movie.id, roomId: A.rooms[0].id, format: 'F2D', from, to, times: ['19:00'] };

    const preview = await http('post', '/admin/sessions/bulk', 'managerA', { ...body, dryRun: true });
    expect(preview.status).toBe(201);
    expect(preview.body).toMatchObject({ total: 14, creatable: 13, created: 0 });

    const refused = await http('post', '/admin/sessions/bulk', 'managerA', body);
    expect(refused.status).toBe(409);
    expect(refused.body.details.conflicts).toHaveLength(1);
    expect(refused.body.details.conflicts[0].with.id).toBe(existing.id);

    const created = await http('post', '/admin/sessions/bulk', 'managerA', { ...body, skipConflicts: true });
    expect(created.body.created).toBe(13);
    const series = await prisma.session.findMany({ where: { seriesId: created.body.seriesId } });
    expect(series).toHaveLength(13);
    expect(series.every((s) => s.status === 'DRAFT')).toBe(true);

    // RN-05: rascunhos não aparecem no site; depois de publicada, aparece.
    const publicSessions = async () =>
      (await request(app.getHttpServer()).get(`/api/v1/sessions?cinema=${A.id}&date=${from}`)).body as { id: string }[];
    expect(await publicSessions()).toHaveLength(0);
    const first = series.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())[0];
    const publish = await http('patch', `/admin/sessions/${first.id}`, 'managerA', { status: 'PUBLISHED' });
    expect(publish.status).toBe(200);
    expect((await publicSessions()).map((s) => s.id)).toEqual([first.id]);
    expect(await audits('session.publish', first.id)).toHaveLength(1);
  });

  it('RN-04: com bilhetes vendidos não muda de sala, hora ou formato', async () => {
    const s = await session();
    await order(s.id, seatsOf(A, 1), true);
    const move = await http('patch', `/admin/sessions/${s.id}`, 'managerA', { startsAt: `${freshDay()}T15:00` });
    expect(move.status).toBe(409);
    expect(move.body.code).toBe('SESSION_HAS_SALES');
    expect((await http('patch', `/admin/sessions/${s.id}`, 'managerA', { status: 'DRAFT' })).status).toBe(409);
    expect((await http('delete', `/admin/sessions/${s.id}`, 'managerA')).status).toBe(409);

    // Sem vendas, muda.
    const free = await session();
    const moved = await http('patch', `/admin/sessions/${free.id}`, 'managerA', { startsAt: `${freshDay()}T15:00` });
    expect(moved.status).toBe(200);
    expect(new Date(moved.body.endsAt).getTime() - new Date(moved.body.startsAt).getTime()).toBe(120 * MINUTE_MS);
  });

  it('RN-45: cancelar a sessão reembolsa os pedidos pagos e cancela os por pagar', async () => {
    const s = await session();
    const paid = await order(s.id, seatsOf(A, 1, 2), true);
    const pending = await order(s.id, seatsOf(A, 5), false);

    expect((await http('post', `/admin/sessions/${s.id}/cancel`, 'managerA', { reason: '' })).status).toBe(400);
    const res = await http('post', `/admin/sessions/${s.id}/cancel`, 'managerA', { reason: 'Avaria do projector' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'CANCELLED', refunded: 1, cancelled: 1, failed: [] });

    const after = await prisma.order.findMany({ where: { sessionId: s.id }, include: { refunds: true } });
    const paidAfter = after.find((o) => o.id === paid.id)!;
    expect(paidAfter.status).toBe('REFUNDED');
    expect(paidAfter.refunds[0]).toMatchObject({ amount: paidAfter.total, destination: 'ORIGINAL_METHOD' }); // inclui a taxa
    expect(after.find((o) => o.id === pending.id)!.status).toBe('CANCELLED');
    expect(await prisma.soldSeat.count({ where: { sessionId: s.id } })).toBe(0);

    const cancelled = await prisma.session.findUniqueOrThrow({ where: { id: s.id } });
    expect(cancelled).toMatchObject({ status: 'CANCELLED', cancelReason: 'Avaria do projector' });
    const publicList = await request(app.getHttpServer()).get(`/api/v1/sessions?cinema=${A.id}`);
    expect(publicList.body.map((x: { id: string }) => x.id)).not.toContain(s.id);
    expect(await audits('session.cancel', s.id)).toHaveLength(1);
    expect((await http('post', `/admin/sessions/${s.id}/cancel`, 'managerA', { reason: 'De novo' })).status).toBe(409);
  });
});

// --- mapa de lugares -------------------------------------------------------

describe('mapa de lugares', () => {
  it('não deixa retirar nem mudar lugares vendidos para sessões futuras', async () => {
    const room = await prisma.room.create({
      data: { cinemaId: A.id, name: `Mapa ${randomUUID().slice(0, 4)}`, formats: ['F2D'], seats: { create: Array.from({ length: 4 }, (_, i) => ({ row: 'A', number: i + 1, x: i, y: 0 })) } },
      include: { seats: { orderBy: { number: 'asc' } } },
    });
    const s = await session(room);
    await order(s.id, [room.seats[0].id], true);

    const current = (await http('get', `/admin/rooms/${room.id}/layout`, 'managerA')).body.seats as { id: string; row: string; number: number; x: number; y: number; kind: string; locked: boolean }[];
    expect(current.find((x) => x.number === 1)!.locked).toBe(true);
    const plain = current.map(({ id, row, number, x, y, kind }) => ({ id, row, number, x, y, kind }));

    const removeSold = await http('put', `/admin/rooms/${room.id}/layout`, 'managerA', { seats: plain.slice(1) });
    expect(removeSold.status).toBe(409);
    expect(removeSold.body.code).toBe('SEATS_SOLD');
    const blockSold = await http('put', `/admin/rooms/${room.id}/layout`, 'managerA', { seats: plain.map((x) => (x.number === 1 ? { ...x, kind: 'BLOCKED' } : x)) });
    expect(blockSold.status).toBe(409);

    // Os outros lugares mudam: A2 VIP, A4 sai, novo A5 de mobilidade reduzida depois de um corredor.
    const next = [
      ...plain.filter((x) => x.number !== 4).map((x) => (x.number === 2 ? { ...x, kind: 'VIP' } : x)),
      { row: 'A', number: 5, x: 5, y: 0, kind: 'ACCESSIBLE' },
    ];
    const saved = await http('put', `/admin/rooms/${room.id}/layout`, 'managerA', { seats: next });
    expect(saved.status).toBe(200);
    expect(saved.body.seats.map((x: { number: number; kind: string }) => `${x.number}${x.kind[0]}`)).toEqual(['1S', '2V', '3S', '5A']);
    expect(await audits('room.layout', room.id)).toHaveLength(1);
  });
});

// --- preços ----------------------------------------------------------------

describe('preços', () => {
  it('RN-26: um preço novo não altera pedidos já criados; a regra antiga fica no histórico', async () => {
    const c = await cinema(`Preços ${randomUUID().slice(0, 4)}`);
    const s = await session(c.rooms[0]);
    const before = await order(s.id, seatsOf(c, 1), false);

    const res = await http('post', '/admin/prices', 'admin', { cinemaId: c.id, format: 'F2D', ticketType: 'NORMAL', amount: 5000 });
    expect(res.status).toBe(201);
    expect(res.body.closed).toBe(1);

    const item = await prisma.orderItem.findFirstOrThrow({ where: { orderId: before.id } });
    expect(item.price).toBe(3500);
    const map = await seats.seatMap(s.id, randomUUID());
    expect(map.prices.standard.NORMAL).toBe(5000);

    const rules = await prisma.priceRule.findMany({ where: { cinemaId: c.id, format: 'F2D', ticketType: 'NORMAL' }, orderBy: { validFrom: 'asc' } });
    expect(rules).toHaveLength(2);
    expect(rules[0].validTo).not.toBeNull();
    expect(await audits('price.create', res.body.rule.id)).toHaveLength(1);

    // Preço agendado para uma terça-feira futura e pré-visualização desse dia.
    const tuesday = Array.from({ length: 14 }, (_, i) => day(20 + i)).find((d) => new Date(`${d}T12:00:00Z`).getUTCDay() === 2)!;
    await http('post', '/admin/prices', 'admin', { cinemaId: c.id, format: 'F2D', ticketType: 'NORMAL', weekday: 2, amount: 2500, validFrom: day(15) });
    const preview = await http('get', `/admin/prices/preview?cinemaId=${c.id}&date=${tuesday}`, 'admin');
    expect(preview.body.formats.F2D.NORMAL).toBe(2500);
    const todayPreview = await http('get', `/admin/prices/preview?cinemaId=${c.id}&date=${day(0)}`, 'admin');
    expect(todayPreview.body.formats.F2D.NORMAL).toBe(5000);

    // Não se mudam preços no passado.
    const past = await http('post', '/admin/prices', 'admin', { cinemaId: c.id, format: 'F2D', ticketType: 'NORMAL', amount: 1, validFrom: day(-3) });
    expect(past.status).toBe(422);
  });

  it('apagar uma alteração agendada repõe a regra anterior', async () => {
    const scheduled = await http('post', '/admin/prices', 'managerA', { cinemaId: A.id, format: 'VIP', ticketType: 'NORMAL', amount: 9000, validFrom: day(30) });
    expect(scheduled.status).toBe(201);
    const list = await http('get', `/admin/prices?cinemaId=${A.id}&format=VIP`, 'managerA');
    expect(list.body.items.map((r: { state: string }) => r.state).sort()).toEqual(['CURRENT', 'SCHEDULED']);
    expect((await http('delete', `/admin/prices/${scheduled.body.rule.id}`, 'managerA')).body).toEqual({ removed: true, ended: false });
    const reopened = await prisma.priceRule.findFirstOrThrow({ where: { cinemaId: A.id, format: 'VIP', ticketType: 'NORMAL' } });
    expect(reopened.validTo).toBeNull();
  });
});

// --- filmes ----------------------------------------------------------------

describe('filmes', () => {
  const body = (extra: object = {}) => ({
    title: `Filme ${randomUUID().slice(0, 6)}`,
    synopsis: 'Sinopse.',
    durationMin: 110,
    ageRating: 12,
    genres: ['Drama'],
    language: 'Português',
    posterUrl: 'https://exemplo.ao/cartaz.jpg',
    releaseDate: day(-10),
    ...extra,
  });

  it('cria com slug a partir do título, recusa slug repetido, e regista na auditoria', async () => {
    const res = await http('post', '/admin/movies', 'admin', body({ title: 'Acção na Ilha' + randomUUID().slice(0, 4) }));
    expect(res.status).toBe(201);
    expect(res.body.slug).toMatch(/^accao-na-ilha/);
    const dup = await http('post', '/admin/movies', 'admin', body({ slug: res.body.slug }));
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('SLUG_TAKEN');
    expect(await audits('movie.create', res.body.id)).toHaveLength(1);
  });

  it('destaque: no máximo 5 filmes', async () => {
    const featured = await prisma.movie.count({ where: { featured: true, active: true } });
    for (let i = featured; i < 5; i++) expect((await http('post', '/admin/movies', 'admin', body({ featured: true }))).status).toBe(201);
    const sixth = await http('post', '/admin/movies', 'admin', body({ featured: true }));
    expect(sixth.status).toBe(409);
    expect(sixth.body.code).toBe('FEATURED_LIMIT');
  });

  it('filme desactivado deixa de aparecer no site', async () => {
    const res = await http('post', '/admin/movies', 'admin', body());
    const d = freshDay();
    const s = await prisma.session.create({
      data: { movieId: res.body.id, roomId: B.rooms[0].id, format: 'F2D', startsAt: fromLuanda(d, '10:00'), endsAt: fromLuanda(d, '23:00'), status: 'PUBLISHED' },
    });
    expect((await request(app.getHttpServer()).get(`/api/v1/movies/${res.body.slug}`)).status).toBe(200);
    expect((await http('patch', `/admin/movies/${res.body.id}`, 'admin', { active: false })).status).toBe(200);
    expect((await request(app.getHttpServer()).get(`/api/v1/movies/${res.body.slug}`)).status).toBe(404);
    const list = await request(app.getHttpServer()).get(`/api/v1/sessions?cinema=${B.id}`);
    expect(list.body.map((x: { id: string }) => x.id)).not.toContain(s.id);
    expect((await http('delete', `/admin/movies/${res.body.id}`, 'admin')).status).toBe(409); // tem sessões
  });

  it('envio de cartaz: só o administrador, só imagens, e fica servido em /uploads', async () => {
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4b50000000049454e44ae426082', 'hex');
    const send = (who: string, buf: Buffer, name: string) =>
      request(app.getHttpServer()).post('/api/v1/admin/uploads/images').set('Authorization', `Bearer ${tokens[who]}`).attach('file', buf, name);

    expect((await send('managerA', png, 'cartaz.png')).status).toBe(403);
    const bad = await send('admin', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'cartaz.png');
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('INVALID_IMAGE');

    const ok = await send('admin', png, 'cartaz.jpg'); // o nome não conta: o tipo vem do conteúdo
    expect(ok.status).toBe(201);
    expect(ok.body.url).toMatch(/^\/uploads\/filmes\/[a-z0-9]+-[0-9a-f]{16}\.png$/);
    const served = await request(app.getHttpServer()).get(ok.body.url);
    expect(served.status).toBe(200);
    expect(served.headers['content-type']).toBe('image/png');
    expect(await audits('upload.image', ok.body.url)).toHaveLength(1);

    const movie = await http('post', '/admin/movies', 'admin', body({ posterUrl: ok.body.url }));
    expect(movie.status).toBe(201);
  });
});

// --- promoções e bar --------------------------------------------------------

describe('promoções e bar', () => {
  const promo = (extra: object = {}) => ({
    code: `T${randomUUID().slice(0, 6)}`,
    kind: 'PERCENT',
    value: 20,
    validFrom: day(-1),
    validTo: day(30),
    ...extra,
  });

  it('o gestor só cria promoções para o seu cinema', async () => {
    const res = await http('post', '/admin/promotions', 'managerA', promo());
    expect(res.status).toBe(201);
    expect(res.body.cinemaIds).toEqual([A.id]);
    expect((await http('post', '/admin/promotions', 'managerA', promo({ cinemaIds: [B.id] }))).status).toBe(403);
    expect((await http('patch', `/admin/promotions/${res.body.id}`, 'managerB', { value: 50 })).status).toBe(404);
    expect((await http('post', '/admin/promotions', 'admin', promo({ value: 150 }))).status).toBe(422);
    const mine = await http('get', '/admin/promotions', 'managerB');
    expect(mine.body.items.map((p: { id: string }) => p.id)).not.toContain(res.body.id);
    expect(await audits('promotion.create', res.body.id)).toHaveLength(1);
  });

  it('snacks: stock diário e produtos de outro cinema', async () => {
    const res = await http('post', '/admin/snacks', 'managerA', { cinemaId: A.id, name: 'Água', price: 500, dailyStock: 50 });
    expect(res.status).toBe(201);
    const list = await http('get', '/admin/snacks', 'managerA');
    expect(list.body.items.find((x: { id: string }) => x.id === res.body.id)).toMatchObject({ availableToday: 50 });
    expect((await http('patch', `/admin/snacks/${res.body.id}`, 'managerB', { price: 1 })).status).toBe(404);
    expect((await http('delete', `/admin/snacks/${res.body.id}`, 'managerA')).body).toEqual({ deleted: true, deactivated: false });
  });
});

// --- configurações ---------------------------------------------------------

describe('configurações', () => {
  it('desligar o Multicaixa Express tira-o dos métodos de pagamento', async () => {
    const methods = async () => (await request(app.getHttpServer()).get('/api/v1/payments/methods')).body.methods as string[];
    expect(await methods()).toContain('MULTICAIXA_EXPRESS');

    const res = await http('put', '/admin/settings', 'admin', { values: { 'payments.express.enabled': false } });
    expect(res.status).toBe(200);
    expect(res.body.items.find((x: { key: string }) => x.key === 'payments.express.enabled')).toMatchObject({ value: false, source: 'database' });
    expect(await methods()).not.toContain('MULTICAIXA_EXPRESS');
    expect(await audits('setting.update', 'payments.express.enabled')).toHaveLength(1);

    // Volta ao valor do .env.
    await http('delete', '/admin/settings/payments.express.enabled', 'admin');
    expect(await methods()).toContain('MULTICAIXA_EXPRESS');
  });

  it('valida o tipo e os textos legais mudam no site', async () => {
    const wrong = await http('put', '/admin/settings', 'admin', { values: { 'order.serviceFee': '300' } });
    expect(wrong.status).toBe(422);
    expect(wrong.body.code).toBe('INVALID_SETTING');
    expect((await http('put', '/admin/settings', 'admin', { values: { 'pricing.vipSeatMode': 'OUTRO' } })).status).toBe(422);
    expect((await http('put', '/admin/settings', 'admin', { values: { inventada: 1 } })).status).toBe(422);

    const terms = '# Termos\n\nTexto **novo**.';
    const ok = await http('put', '/admin/settings', 'admin', { values: { 'legal.terms': terms, 'legal.termsVersion': '2027-01' } });
    expect(ok.status).toBe(200);
    const legal = await request(app.getHttpServer()).get('/api/v1/legal');
    expect(legal.body).toMatchObject({ terms, version: '2027-01' });
  });

  it('lugares VIP em salas normais: suplemento em vez da tabela VIP', async () => {
    const c = await cinema(`VIP ${randomUUID().slice(0, 4)}`);
    await prisma.seat.updateMany({ where: { roomId: c.rooms[0].id, number: 8 }, data: { kind: 'VIP' } });
    const s = await session(c.rooms[0]);
    expect((await seats.seatMap(s.id, randomUUID())).prices.vip.NORMAL).toBe(7500);
    await http('put', '/admin/settings', 'admin', { values: { 'pricing.vipSeatMode': 'SURCHARGE', 'pricing.vipSeatSurchargeKz': 1000 } });
    expect((await seats.seatMap(s.id, randomUUID())).prices.vip.NORMAL).toBe(4500);
  });
});
