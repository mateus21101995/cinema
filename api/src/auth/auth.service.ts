import { randomBytes } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import type { Prisma, Role, User } from '@prisma/client';
import type { Response } from 'express';
import { appUrl } from '../common/env.js';
import { BusinessError } from '../common/errors.js';
import { PrismaService } from '../infra/prisma.service.js';
import { MailService } from '../notifications/mail.service.js';
import { SmsService } from '../notifications/sms.service.js';
import { forbidden, unauthorized } from './auth.guard.js';
import { OneTimeCodes } from './one-time-code.js';
import { hashSecret, verifySecret } from './password.js';
import { BACKOFFICE_ROLES, STAFF_ROLES, type Audience, type Principal } from './principal.js';
import { ACCESS_TTL_SECONDS, hashToken, newRefreshToken, signAccess } from './tokens.js';

const MAX_FAILURES = 5; // RN-81 e PIN (cap. 12)
const LOCK_MS = 15 * 60_000;
const HOUR = 3_600_000;
/** Duração do refresh token. No /staff: 30 min sem uso e nunca mais de 8 horas (cap. 11.2). */
const REFRESH = {
  customer: { idle: 30 * 24 * HOUR, max: Infinity },
  backoffice: { idle: 12 * HOUR, max: Infinity },
  staff: { idle: 30 * 60_000, max: 8 * HOUR },
} satisfies Record<Audience, { idle: number; max: number }>;

const cookieName = (audience: Audience) => `zap_rt_${audience}`;
type StaffClaims = { post: string; roomId: string | null; cinemaId: string };

const invalidLogin = () => new BusinessError('INVALID_CREDENTIALS', 'Email ou palavra-passe errados.', HttpStatus.UNAUTHORIZED);

/** "body": app móvel, sem cookies; o refresh token vem na resposta e fica no armazenamento seguro do telemóvel. */
export type Transport = 'cookie' | 'body';

export interface Session {
  accessToken: string;
  refreshToken?: string;
  expiresIn: number;
  user: { id: string; name: string; email: string; phone: string | null; role: Role; cinemaId: string | null; post?: string; roomId?: string | null };
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly codes: OneTimeCodes,
    private readonly mail: MailService,
    private readonly sms: SmsService,
  ) {}

  /** Passo 1 do registo: código enviado para o email, que prova que o email é do cliente. */
  async startRegistration(email: string) {
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      // Não revela se a conta existe; quem já tem conta recebe um aviso em vez do código.
      await this.mail.deliver({ to: email, subject: 'Já tens conta no Cinema', html: `<p>Alguém tentou criar uma conta com este email, que já está registado. Para entrar, usa <a href="${appUrl()}/conta/entrar">${appUrl()}/conta/entrar</a>.</p>` });
      return;
    }
    const code = await this.codes.issue('register', email);
    await this.mail.deliver({ to: email, subject: `Código de confirmação: ${code}`, html: `<p>O teu código para criar a conta no Cinema é <strong style="font-size:20px">${code}</strong>. É válido durante 10 minutos.</p>` });
  }

  async register(input: { name: string; email: string; phone: string; password: string; code: string }, res: Response, transport: Transport = 'cookie') {
    if (!(await this.codes.consume('register', input.email, input.code))) {
      throw new BusinessError('INVALID_CODE', 'O código não está correcto ou já expirou.');
    }
    const user = await this.prisma.$transaction(async (tx) => {
      if (await tx.user.findUnique({ where: { email: input.email } })) {
        throw new BusinessError('EMAIL_TAKEN', 'Já existe uma conta com este email.', HttpStatus.CONFLICT);
      }
      const created = await tx.user.create({
        data: { name: input.name, email: input.email, phone: input.phone, passwordHash: await hashSecret(input.password) },
      });
      // Compras feitas como convidado com o mesmo email ficam na conta (cap. 3.3).
      await tx.order.updateMany({ where: { email: input.email, userId: null }, data: { userId: created.id } });
      return created;
    });
    return this.startSession(user, 'customer', res, undefined, transport);
  }

  async login(input: { email: string; password: string }, audience: 'customer' | 'backoffice', res: Response, transport: Transport = 'cookie') {
    if (transport === 'body' && audience !== 'customer') throw forbidden();
    const user = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (!user || user.deletedAt) {
      await verifySecret(null, input.password);
      throw invalidLogin();
    }
    await this.checkSecret(user, user.passwordHash, input.password, invalidLogin);
    if (audience === 'customer' && user.role !== 'CUSTOMER') {
      throw forbidden('Esta é uma conta de funcionário. Entra pelo backoffice.');
    }
    if (audience === 'backoffice' && !(BACKOFFICE_ROLES as readonly Role[]).includes(user.role)) throw invalidLogin();
    return this.startSession(user, audience, res, undefined, transport);
  }

  /** Entrada com código por SMS: a resposta é sempre igual, exista ou não a conta. */
  async requestSmsCode(phone: string) {
    const user = await this.prisma.user.findFirst({ where: { phone, role: 'CUSTOMER', deletedAt: null } });
    if (!user) return;
    const code = await this.codes.issue('login', phone);
    await this.sms.send(phone, `Cinema: o teu código de entrada é ${code}. Não o partilhes.`);
  }

  async loginWithSmsCode(phone: string, code: string, res: Response, transport: Transport = 'cookie') {
    const user = await this.prisma.user.findFirst({ where: { phone, role: 'CUSTOMER', deletedAt: null } });
    if (!user || !(await this.codes.consume('login', phone, code))) {
      throw new BusinessError('INVALID_CODE', 'O código não está correcto ou já expirou.', HttpStatus.UNAUTHORIZED);
    }
    this.assertUsable(user);
    return this.startSession(user, 'customer', res, undefined, transport);
  }

  /** Painel /staff: email + PIN, ligado ao cinema e ao posto (cap. 3.4). */
  async staffLogin(input: { email: string; pin: string; post: string; roomId?: string; cinemaId?: string }, res: Response) {
    const wrong = () => new BusinessError('INVALID_CREDENTIALS', 'Email ou PIN errados.', HttpStatus.UNAUTHORIZED);
    const user = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (!user || !(STAFF_ROLES as readonly Role[]).includes(user.role)) {
      await verifySecret(null, input.pin);
      throw wrong();
    }
    await this.checkSecret(user, user.pinHash, input.pin, wrong);
    const cinemaId = user.role === 'ADMIN' ? input.cinemaId : user.cinemaId;
    if (!cinemaId) throw new BusinessError('CINEMA_REQUIRED', 'Escolhe o cinema deste posto.');
    if (input.roomId) {
      const room = await this.prisma.room.findFirst({ where: { id: input.roomId, cinemaId } });
      if (!room) throw new BusinessError('INVALID_ROOM', 'Essa sala não pertence ao teu cinema.');
    }
    return this.startSession(user, 'staff', res, { post: input.post, roomId: input.roomId ?? null, cinemaId });
  }

  /**
   * /staff: muda o posto ou a sala sem voltar a pedir o PIN. Roda o refresh token na mesma
   * família, por isso a sessão continua limitada a 8 horas desde a entrada (cap. 11.2).
   */
  async changeStaffPost(principal: Principal, token: string | undefined, input: { post: string; roomId: string | null }, res: Response) {
    if (!token) throw unauthorized();
    const stored = await this.prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } });
    if (!stored || stored.revokedAt || stored.expiresAt < new Date() || stored.userId !== principal.id || !stored.claims) throw unauthorized();
    this.assertUsable(stored.user);
    const { cinemaId } = stored.claims as StaffClaims;
    if (input.roomId && !(await this.prisma.room.findFirst({ where: { id: input.roomId, cinemaId } }))) {
      throw new BusinessError('INVALID_ROOM', 'Essa sala não pertence ao teu cinema.');
    }
    const { count } = await this.prisma.refreshToken.updateMany({ where: { id: stored.id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!count) throw unauthorized();
    return this.issue(stored.user, 'staff', res, stored.family, { cinemaId, post: input.post, roomId: input.roomId });
  }

  /** Rotação: cada refresh token serve uma vez. Se um token já usado aparecer, a família inteira é revogada. */
  async refresh(audience: Audience, token: string | undefined, res: Response, transport: Transport = 'cookie') {
    if (transport === 'body' && audience !== 'customer') throw forbidden();
    if (!token) throw unauthorized();
    const stored = await this.prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } });
    if (!stored) throw unauthorized();
    if (stored.revokedAt) {
      await this.prisma.refreshToken.updateMany({ where: { family: stored.family, revokedAt: null }, data: { revokedAt: new Date() } });
      this.clearCookie(audience, res);
      throw unauthorized();
    }
    if (stored.expiresAt < new Date()) throw unauthorized();
    // Só aceita o token se ainda for válido para esta área (perfil pode ter mudado entretanto).
    try {
      this.assertUsable(stored.user);
    } catch (error) {
      await this.revokeFamily(stored.family);
      throw error;
    }
    const claims = (stored.claims ?? undefined) as StaffClaims | undefined;
    const allowed = audience === 'customer' ? stored.user.role === 'CUSTOMER' : audience === 'staff' ? Boolean(claims) : (BACKOFFICE_ROLES as readonly Role[]).includes(stored.user.role);
    if (!allowed) throw unauthorized();

    await this.prisma.refreshToken.update({ where: { id: stored.id }, data: { revokedAt: new Date() } });
    return this.issue(stored.user, audience, res, stored.family, claims, transport);
  }

  async logout(audience: Audience, token: string | undefined, res: Response) {
    if (token) {
      const stored = await this.prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(token) } });
      if (stored) await this.revokeFamily(stored.family);
    }
    this.clearCookie(audience, res);
  }

  /** Termina todas as sessões de um utilizador (bloqueio, eliminação, mudança de perfil). */
  async revokeAll(userId: string) {
    await this.prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  private revokeFamily(family: string) {
    return this.prisma.refreshToken.updateMany({ where: { family, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  private async checkSecret(user: User, stored: string | null, given: string, error: () => BusinessError) {
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      const minutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000);
      throw new BusinessError('ACCOUNT_LOCKED', `Demasiadas tentativas falhadas. Tenta de novo daqui a ${minutes} min.`, HttpStatus.TOO_MANY_REQUESTS);
    }
    if (await verifySecret(stored, given)) {
      if (user.pinFailures) await this.prisma.user.update({ where: { id: user.id }, data: { pinFailures: 0, lockedUntil: null } });
      this.assertUsable(user);
      return;
    }
    const failures = user.pinFailures + 1;
    const lock = failures >= MAX_FAILURES;
    await this.prisma.user.update({
      where: { id: user.id },
      data: { pinFailures: lock ? 0 : failures, lockedUntil: lock ? new Date(Date.now() + LOCK_MS) : undefined },
    });
    throw error();
  }

  private assertUsable(user: User) {
    if (user.deletedAt || !user.active) throw unauthorized();
    if (user.blockedAt) throw new BusinessError('ACCOUNT_BLOCKED', 'Esta conta está bloqueada. Contacta a bilheteira.', HttpStatus.FORBIDDEN);
  }

  private startSession(user: User, audience: Audience, res: Response, claims?: StaffClaims, transport: Transport = 'cookie') {
    return this.issue(user, audience, res, `${Date.now()}.${randomBytes(9).toString('base64url')}`, claims, transport);
  }

  private async issue(user: User, audience: Audience, res: Response, family: string, claims?: StaffClaims, transport: Transport = 'cookie'): Promise<Session> {
    const { idle, max } = REFRESH[audience];
    const started = Number(family.split('.')[0]);
    const expiresAt = new Date(Math.min(Date.now() + idle, started + max));
    if (expiresAt.getTime() <= Date.now()) throw unauthorized();

    const token = newRefreshToken();
    await this.prisma.refreshToken.create({
      data: { userId: user.id, family, tokenHash: hashToken(token), expiresAt, claims: claims as Prisma.InputJsonValue | undefined },
    });
    if (transport === 'cookie') {
      res.cookie(cookieName(audience), token, {
        httpOnly: true,
        secure: appUrl().startsWith('https'),
        sameSite: 'strict',
        path: '/api/v1/auth',
        expires: expiresAt,
      });
    }
    const principal: Principal = {
      id: user.id,
      role: user.role,
      cinemaId: claims?.cinemaId ?? user.cinemaId,
      post: claims?.post,
      roomId: claims?.roomId,
      audience,
    };
    return {
      accessToken: await signAccess(principal),
      expiresIn: ACCESS_TTL_SECONDS,
      refreshToken: transport === 'body' ? token : undefined,
      user: { id: user.id, name: user.name, email: user.email, phone: user.phone, role: user.role, cinemaId: principal.cinemaId, post: claims?.post, roomId: claims?.roomId },
    };
  }

  private clearCookie(audience: Audience, res: Response) {
    res.clearCookie(cookieName(audience), { path: '/api/v1/auth' });
  }
}

export { cookieName };
