import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { Role } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { cinemaScope } from '../src/auth/auth.guard.js';
import { OneTimeCodes } from '../src/auth/one-time-code.js';
import { hashSecret } from '../src/auth/password.js';
import type { Principal } from '../src/auth/principal.js';
import { PrismaService } from '../src/infra/prisma.service.js';
import { setupApp } from '../src/setup.js';

let app: NestExpressApplication;
let prisma: PrismaService;
let cinemaId: string;
let roomId: string;

const PASSWORD = 'palavra-passe-de-teste';

beforeAll(async () => {
  const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = setupApp(module.createNestApplication<NestExpressApplication>({ rawBody: true }));
  await app.init();
  prisma = app.get(PrismaService);
  const cinema = await prisma.cinema.create({
    data: { name: `Cinema ${randomUUID()}`, address: 'Rua', city: 'Luanda', rooms: { create: { name: 'Sala 1', formats: ['F2D'] } } },
    include: { rooms: true },
  });
  cinemaId = cinema.id;
  roomId = cinema.rooms[0].id;
});

afterAll(() => app?.close());

const email = () => `u-${randomUUID()}@exemplo.ao`;

async function user(role: Role, extra: { pin?: string; cinemaId?: string | null; phone?: string } = {}) {
  return prisma.user.create({
    data: {
      name: 'Teste',
      email: email(),
      role,
      phone: extra.phone,
      passwordHash: await hashSecret(PASSWORD),
      pinHash: extra.pin ? await hashSecret(extra.pin) : null,
      cinemaId: extra.cinemaId === undefined ? (role === 'CUSTOMER' ? null : cinemaId) : extra.cinemaId,
    },
  });
}

const cookieOf = (res: request.Response, audience: string) =>
  ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith(`zap_rt_${audience}=`))!.split(';')[0];

describe('entrada e sessões', () => {
  it('login do cliente, /auth/me e cookie httpOnly SameSite=Strict só para /api/v1/auth', async () => {
    const u = await user('CUSTOMER');
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login?audience=customer')
      .send({ email: u.email.toUpperCase(), password: PASSWORD })
      .expect(200);
    const cookie = ([] as string[]).concat(res.headers['set-cookie'])[0];
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
    expect(res.body.refreshToken).toBeUndefined();
    const me = await request(app.getHttpServer()).get('/api/v1/auth/me').set('authorization', `Bearer ${res.body.accessToken}`).expect(200);
    expect(me.body).toMatchObject({ id: u.id, role: 'CUSTOMER', audience: 'customer' });
  });

  it('sem token ou com token alterado: 401', async () => {
    await request(app.getHttpServer()).get('/api/v1/auth/me').expect(401);
    const u = await user('CUSTOMER');
    const { body } = await request(app.getHttpServer()).post('/api/v1/auth/login?audience=customer').send({ email: u.email, password: PASSWORD });
    const tampered = body.accessToken.slice(0, -2) + (body.accessToken.endsWith('a') ? 'bb' : 'aa');
    await request(app.getHttpServer()).get('/api/v1/auth/me').set('authorization', `Bearer ${tampered}`).expect(401);
  });

  it('cada área tem as suas contas: cliente não entra no backoffice, funcionário não entra como cliente', async () => {
    const customer = await user('CUSTOMER');
    const manager = await user('MANAGER');
    await request(app.getHttpServer()).post('/api/v1/auth/login?audience=backoffice').send({ email: customer.email, password: PASSWORD }).expect(401);
    await request(app.getHttpServer()).post('/api/v1/auth/login?audience=customer').send({ email: manager.email, password: PASSWORD }).expect(403);
    await request(app.getHttpServer()).post('/api/v1/auth/login?audience=backoffice').send({ email: manager.email, password: PASSWORD }).expect(200);
  });

  it('refresh rotativo: o token usado deixa de servir e reutilizá-lo revoga a sessão inteira', async () => {
    const u = await user('MANAGER');
    const login = await request(app.getHttpServer()).post('/api/v1/auth/login?audience=backoffice').send({ email: u.email, password: PASSWORD }).expect(200);
    const first = cookieOf(login, 'backoffice');
    const rotated = await request(app.getHttpServer()).post('/api/v1/auth/refresh?audience=backoffice').set('cookie', first).expect(200);
    const second = cookieOf(rotated, 'backoffice');
    expect(second).not.toBe(first);

    await request(app.getHttpServer()).post('/api/v1/auth/refresh?audience=backoffice').set('cookie', first).expect(401);
    await request(app.getHttpServer()).post('/api/v1/auth/refresh?audience=backoffice').set('cookie', second).expect(401);
  });

  it('o cookie de uma área não abre outra', async () => {
    const u = await user('CUSTOMER');
    const login = await request(app.getHttpServer()).post('/api/v1/auth/login?audience=customer').send({ email: u.email, password: PASSWORD });
    const cookie = cookieOf(login, 'customer').replace('zap_rt_customer', 'zap_rt_backoffice');
    await request(app.getHttpServer()).post('/api/v1/auth/refresh?audience=backoffice').set('cookie', cookie).expect(401);
  });

  it('logout revoga o refresh token', async () => {
    const u = await user('CUSTOMER');
    const login = await request(app.getHttpServer()).post('/api/v1/auth/login?audience=customer').send({ email: u.email, password: PASSWORD });
    const cookie = cookieOf(login, 'customer');
    await request(app.getHttpServer()).post('/api/v1/auth/logout?audience=customer').set('cookie', cookie).expect(204);
    await request(app.getHttpServer()).post('/api/v1/auth/refresh?audience=customer').set('cookie', cookie).expect(401);
  });

  it('RN-81: 5 tentativas falhadas bloqueiam 15 minutos, mesmo com a palavra-passe certa', async () => {
    const u = await user('CUSTOMER');
    for (let i = 0; i < 5; i++) {
      await request(app.getHttpServer()).post('/api/v1/auth/login?audience=customer').send({ email: u.email, password: 'errada' }).expect(401);
    }
    const locked = await request(app.getHttpServer()).post('/api/v1/auth/login?audience=customer').send({ email: u.email, password: PASSWORD }).expect(429);
    expect(locked.body.code).toBe('ACCOUNT_LOCKED');
    await prisma.user.update({ where: { id: u.id }, data: { lockedUntil: new Date(Date.now() - 1000) } });
    await request(app.getHttpServer()).post('/api/v1/auth/login?audience=customer').send({ email: u.email, password: PASSWORD }).expect(200);
  });

  it('conta bloqueada pelo backoffice não entra nem renova', async () => {
    const u = await user('CUSTOMER');
    const login = await request(app.getHttpServer()).post('/api/v1/auth/login?audience=customer').send({ email: u.email, password: PASSWORD }).expect(200);
    await prisma.user.update({ where: { id: u.id }, data: { blockedAt: new Date() } });
    await request(app.getHttpServer()).post('/api/v1/auth/refresh?audience=customer').set('cookie', cookieOf(login, 'customer')).expect(403);
    await request(app.getHttpServer()).post('/api/v1/auth/login?audience=customer').send({ email: u.email, password: PASSWORD }).expect(403);
  });

  it('app móvel: refresh token no corpo (só para clientes)', async () => {
    const u = await user('CUSTOMER');
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login?audience=customer&transport=body')
      .send({ email: u.email, password: PASSWORD })
      .expect(200);
    expect(login.headers['set-cookie']).toBeUndefined();
    const refreshed = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh?audience=customer&transport=body')
      .send({ refreshToken: login.body.refreshToken })
      .expect(200);
    expect(refreshed.body.refreshToken).not.toBe(login.body.refreshToken);
    const manager = await user('MANAGER');
    await request(app.getHttpServer()).post('/api/v1/auth/login?audience=backoffice&transport=body').send({ email: manager.email, password: PASSWORD }).expect(403);
  });
});

describe('registo e código por SMS', () => {
  it('registo exige o código enviado por email e associa as compras de convidado com o mesmo email', async () => {
    const address = email();
    await request(app.getHttpServer()).post('/api/v1/auth/register/start').send({ email: address }).expect(204);
    const body = { name: 'Ana', email: address, phone: '923 111 222', password: 'uma-boa-palavra' };
    await request(app.getHttpServer()).post('/api/v1/auth/register').send({ ...body, code: '000000' }).expect(422);

    // O código só existe no email; o teste lê-o emitindo um novo pelo serviço.
    const code = await app.get(OneTimeCodes).issue('register', address);
    const res = await request(app.getHttpServer()).post('/api/v1/auth/register').send({ ...body, code }).expect(201);
    expect(res.body.user).toMatchObject({ email: address, phone: '+244923111222', role: 'CUSTOMER' });
    await request(app.getHttpServer()).post('/api/v1/auth/register').send({ ...body, code }).expect(422); // uso único
  });

  it('entrada com código por SMS; 5 erros invalidam o código', async () => {
    const phone = `+2449${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    const u = await user('CUSTOMER', { phone });
    await request(app.getHttpServer()).post('/api/v1/auth/otp').send({ phone }).expect(204);
    const codes = app.get(OneTimeCodes);
    const code = await codes.issue('login', phone);
    for (let i = 0; i < 5; i++) {
      await request(app.getHttpServer()).post('/api/v1/auth/otp/verify').send({ phone, code: code === '111111' ? '222222' : '111111' }).expect(401);
    }
    await request(app.getHttpServer()).post('/api/v1/auth/otp/verify').send({ phone, code }).expect(401);
    const fresh = await codes.issue('login', phone);
    const ok = await request(app.getHttpServer()).post('/api/v1/auth/otp/verify').send({ phone, code: fresh }).expect(200);
    expect(ok.body.user.id).toBe(u.id);
  });

  it('pedir código para um telemóvel sem conta responde igual (não revela contas)', async () => {
    await request(app.getHttpServer()).post('/api/v1/auth/otp').send({ phone: '+244999999999' }).expect(204);
  });
});

describe('painel /staff', () => {
  it('entrada com PIN fica ligada ao cinema, posto e sala', async () => {
    const door = await user('STAFF_DOOR', { pin: '246810' });
    const res = await request(app.getHttpServer())
      .post('/api/v1/staff/login')
      .send({ email: door.email, pin: '246810', post: 'Entrada Sala 1', roomId })
      .expect(200);
    expect(res.body.user).toMatchObject({ cinemaId, post: 'Entrada Sala 1', roomId });
    // O posto mantém-se ao renovar.
    const refreshed = await request(app.getHttpServer()).post('/api/v1/auth/refresh?audience=staff').set('cookie', cookieOf(res, 'staff')).expect(200);
    expect(refreshed.body.user).toMatchObject({ post: 'Entrada Sala 1', roomId });
  });

  it('PIN errado bloqueia ao 5.º erro; sala de outro cinema é recusada; clientes não entram', async () => {
    const door = await user('STAFF_DOOR', { pin: '135790' });
    const other = await prisma.cinema.create({
      data: { name: `Outro ${randomUUID()}`, address: 'Rua', city: 'Luanda', rooms: { create: { name: 'Sala X', formats: ['F2D'] } } },
      include: { rooms: true },
    });
    await request(app.getHttpServer()).post('/api/v1/staff/login').send({ email: door.email, pin: '135790', post: 'Entrada', roomId: other.rooms[0].id }).expect(422);
    for (let i = 0; i < 5; i++) {
      await request(app.getHttpServer()).post('/api/v1/staff/login').send({ email: door.email, pin: '000000', post: 'Entrada' }).expect(401);
    }
    await request(app.getHttpServer()).post('/api/v1/staff/login').send({ email: door.email, pin: '135790', post: 'Entrada' }).expect(429);
    const customer = await user('CUSTOMER');
    await request(app.getHttpServer()).post('/api/v1/staff/login').send({ email: customer.email, pin: '123456', post: 'Entrada' }).expect(401);
  });
});

describe('cinemaScope (cap. 9.4)', () => {
  const p = (role: Role, cinema: string | null): Principal => ({ id: 'x', role, cinemaId: cinema, audience: 'backoffice' });

  it('administrador vê tudo ou o cinema pedido; gestor só o seu', () => {
    expect(cinemaScope(p('ADMIN', null))).toBeNull();
    expect(cinemaScope(p('ADMIN', null), 'c2')).toBe('c2');
    expect(cinemaScope(p('MANAGER', 'c1'))).toBe('c1');
    expect(cinemaScope(p('MANAGER', 'c1'), 'c1')).toBe('c1');
    expect(() => cinemaScope(p('MANAGER', 'c1'), 'c2')).toThrow();
    expect(() => cinemaScope(p('BOX_OFFICE', null))).toThrow();
  });
});
