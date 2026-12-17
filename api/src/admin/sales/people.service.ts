import { HttpStatus, Injectable } from '@nestjs/common';
import type { Prisma, Role, User } from '@prisma/client';
import { AuditService } from '../../audit/audit.service.js';
import { cinemaScope, forbidden } from '../../auth/auth.guard.js';
import { AuthService } from '../../auth/auth.service.js';
import { hashSecret } from '../../auth/password.js';
import type { Principal } from '../../auth/principal.js';
import { BusinessError, notFound } from '../../common/errors.js';
import { PrismaService } from '../../infra/prisma.service.js';
import { PointsService } from '../../loyalty/points.service.js';
import { paging } from './common.js';
import { MANAGER_MANAGES, STAFF_ROLES_ALL, type BlockDto, type CreateUserDto, type CustomerQuery, type UpdateUserDto, type UserQuery } from './people.dto.js';

/** Perfis que entram no painel /staff com PIN e no /admin com palavra-passe (cap. 1.3, 3.4). */
const NEEDS_PIN: Role[] = ['STAFF_DOOR', 'STAFF_BAR'];
const NEEDS_PASSWORD: Role[] = ['BOX_OFFICE', 'MANAGER', 'ADMIN'];

/** Clientes / ZAP Fã e funcionários (cap. 3.5). Tudo o que muda fica na auditoria (cap. 12). */
@Injectable()
export class PeopleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly points: PointsService,
    private readonly audit: AuditService,
  ) {}

  // --- clientes --------------------------------------------------------------

  /** Gestores vêem os clientes com compras no seu cinema; o administrador vê todos. */
  private customerWhere(user: Principal): Prisma.UserWhereInput {
    const scope = cinemaScope(user);
    return { role: 'CUSTOMER', deletedAt: null, ...(scope ? { orders: { some: { session: { room: { cinemaId: scope } } } } } : {}) };
  }

  async customers(user: Principal, q: CustomerQuery) {
    const { skip, take, page, pageSize } = paging(q);
    const and: Prisma.UserWhereInput[] = [this.customerWhere(user)];
    const text = q.q?.trim();
    if (text) {
      const digits = text.replace(/\D/g, '');
      and.push({
        OR: [
          { name: { contains: text, mode: 'insensitive' } },
          { email: { contains: text.toLowerCase(), mode: 'insensitive' } },
          ...(digits.length >= 3 ? [{ phone: { contains: digits } }] : []),
        ],
      });
    }
    if (q.state === 'blocked') and.push({ blockedAt: { not: null } });
    if (q.state === 'active') and.push({ blockedAt: null });
    const where = { AND: and };
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
        select: { id: true, name: true, email: true, phone: true, points: true, credit: true, blockedAt: true, createdAt: true, _count: { select: { orders: true } } },
      }),
      this.prisma.user.count({ where }),
    ]);
    return { page, pageSize, total, items: rows.map(({ _count, ...u }) => ({ ...u, orders: _count.orders })) };
  }

  async customer(user: Principal, id: string) {
    const customer = await this.prisma.user.findFirst({ where: { AND: [{ id }, this.customerWhere(user)] } });
    if (!customer) throw notFound('Cliente');
    const scope = cinemaScope(user);
    const [orders, summary, blockLog] = await Promise.all([
      this.prisma.order.findMany({
        where: { userId: id, ...(scope ? { session: { room: { cinemaId: scope } } } : {}) },
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: {
          id: true,
          code: true,
          status: true,
          channel: true,
          total: true,
          createdAt: true,
          _count: { select: { items: true } },
          session: { select: { startsAt: true, movie: { select: { title: true } }, room: { select: { cinema: { select: { name: true } } } } } },
        },
      }),
      this.points.summary(id),
      this.prisma.auditLog.findFirst({ where: { entity: 'User', entityId: id, action: 'customer.blocked' }, orderBy: { createdAt: 'desc' } }),
    ]);
    return {
      id: customer.id,
      name: customer.name,
      email: customer.email,
      phone: customer.phone,
      createdAt: customer.createdAt,
      credit: customer.credit,
      blockedAt: customer.blockedAt,
      blockReason: customer.blockedAt ? (blockLog?.reason ?? null) : null,
      lockedUntil: customer.lockedUntil,
      points: summary,
      orders: orders.map((o) => ({
        id: o.id,
        code: o.code,
        status: o.status,
        channel: o.channel,
        total: o.total,
        tickets: o._count.items,
        createdAt: o.createdAt,
        movie: o.session.movie.title,
        startsAt: o.session.startsAt,
        cinema: o.session.room.cinema.name,
      })),
    };
  }

  /** Bloquear termina logo todas as sessões do cliente (os refresh tokens deixam de servir). */
  async setBlocked(user: Principal, id: string, blocked: boolean, dto?: BlockDto) {
    const customer = await this.prisma.user.findFirst({ where: { AND: [{ id }, this.customerWhere(user)] } });
    if (!customer) throw notFound('Cliente');
    await this.prisma.user.update({ where: { id }, data: { blockedAt: blocked ? new Date() : null, ...(blocked ? {} : { lockedUntil: null, pinFailures: 0 }) } });
    if (blocked) await this.auth.revokeAll(id);
    await this.audit.log(user, {
      action: blocked ? 'customer.blocked' : 'customer.unblocked',
      entity: 'User',
      entityId: id,
      before: { blockedAt: customer.blockedAt },
      after: { blocked },
      reason: dto?.reason,
    });
    return { id, blocked };
  }

  // --- funcionários ----------------------------------------------------------

  async users(user: Principal, q: UserQuery) {
    const scope = cinemaScope(user, q.cinemaId);
    const { skip, take, page, pageSize } = paging(q);
    const text = q.q?.trim();
    const where: Prisma.UserWhereInput = {
      role: q.role ? q.role : { in: [...STAFF_ROLES_ALL] },
      deletedAt: null,
      ...(scope ? { cinemaId: scope } : {}),
      ...(q.state === 'active' ? { active: true } : q.state === 'inactive' ? { active: false } : {}),
      ...(text ? { OR: [{ name: { contains: text, mode: 'insensitive' } }, { email: { contains: text, mode: 'insensitive' } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        skip,
        take,
        orderBy: [{ active: 'desc' }, { name: 'asc' }],
        include: { cinema: { select: { id: true, name: true } }, refreshTokens: { orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } } },
      }),
      this.prisma.user.count({ where }),
    ]);
    return { page, pageSize, total, items: rows.map((u) => this.userView(user, u)) };
  }

  async userDetail(user: Principal, id: string) {
    const target = await this.manageable(user, id, true);
    const [logs, scans] = await Promise.all([
      this.prisma.auditLog.findMany({ where: { actorId: id }, orderBy: { createdAt: 'desc' }, take: 100 }),
      this.prisma.scan.findMany({
        where: { staffId: id },
        orderBy: { scannedAt: 'desc' },
        take: 100,
        include: { order: { select: { code: true } } },
      }),
    ]);
    return {
      ...this.userView(user, target),
      activity: logs.map((l) => ({ id: l.id, action: l.action, entity: l.entity, entityId: l.entityId, reason: l.reason, createdAt: l.createdAt })),
      scans: scans.map((s) => ({
        id: s.id,
        kind: s.kind,
        result: s.result,
        admitted: s.admitted,
        post: s.post,
        offline: s.offline,
        conflict: s.conflict,
        code: s.order?.code ?? null,
        scannedAt: s.scannedAt,
      })),
    };
  }

  async createUser(actor: Principal, dto: CreateUserDto) {
    const cinemaId = await this.allowedAssignment(actor, dto.role, dto.cinemaId);
    if (NEEDS_PIN.includes(dto.role) && !dto.pin) throw new BusinessError('PIN_REQUIRED', 'Este perfil entra no painel de validação com um PIN de 6 dígitos.');
    if (NEEDS_PASSWORD.includes(dto.role) && !dto.password) throw new BusinessError('PASSWORD_REQUIRED', 'Este perfil entra no backoffice com palavra-passe.');
    if (await this.prisma.user.findUnique({ where: { email: dto.email } })) {
      throw new BusinessError('EMAIL_TAKEN', 'Já existe uma conta com este email.', HttpStatus.CONFLICT);
    }
    const created = await this.prisma.user.create({
      data: {
        name: dto.name,
        email: dto.email,
        phone: dto.phone,
        role: dto.role,
        cinemaId,
        pinHash: dto.pin ? await hashSecret(dto.pin) : null,
        passwordHash: dto.password ? await hashSecret(dto.password) : null,
      },
      include: { cinema: { select: { id: true, name: true } } },
    });
    await this.audit.log(actor, {
      action: 'user.created',
      entity: 'User',
      entityId: created.id,
      after: { name: created.name, email: created.email, role: created.role, cinemaId, pin: Boolean(dto.pin), password: Boolean(dto.password) },
      cinemaId,
    });
    return this.userView(actor, { ...created, refreshTokens: [] });
  }

  async updateUser(actor: Principal, id: string, dto: UpdateUserDto) {
    const target = await this.manageable(actor, id);
    const role = dto.role ?? target.role;
    const roleChanged = role !== target.role || (dto.cinemaId !== undefined && dto.cinemaId !== target.cinemaId);
    if (roleChanged && target.id === actor.id) throw forbidden('Não podes mudar o teu próprio perfil.');
    const cinemaId = roleChanged ? await this.allowedAssignment(actor, role, dto.cinemaId ?? target.cinemaId ?? undefined) : target.cinemaId;
    if (NEEDS_PASSWORD.includes(role) && !target.passwordHash && !dto.password) {
      throw new BusinessError('PASSWORD_REQUIRED', 'Este perfil entra no backoffice com palavra-passe: define uma.');
    }
    if (NEEDS_PIN.includes(role) && !target.pinHash) throw new BusinessError('PIN_REQUIRED', 'Define primeiro um PIN para este perfil.');
    const updated = await this.prisma.user.update({
      where: { id },
      data: {
        name: dto.name,
        phone: dto.phone,
        role,
        cinemaId,
        ...(dto.password ? { passwordHash: await hashSecret(dto.password) } : {}),
      },
      include: { cinema: { select: { id: true, name: true } } },
    });
    // Mudar o perfil, o cinema ou a palavra-passe termina as sessões abertas.
    if (roleChanged || dto.password) await this.auth.revokeAll(id);
    await this.audit.log(actor, {
      action: 'user.updated',
      entity: 'User',
      entityId: id,
      before: { name: target.name, phone: target.phone, role: target.role, cinemaId: target.cinemaId },
      after: { name: updated.name, phone: updated.phone, role: updated.role, cinemaId: updated.cinemaId, passwordChanged: Boolean(dto.password) },
      cinemaId: updated.cinemaId,
    });
    return this.userView(actor, { ...updated, refreshTokens: [] });
  }

  async resetPin(actor: Principal, id: string, pin: string) {
    const target = await this.manageable(actor, id);
    await this.prisma.user.update({ where: { id }, data: { pinHash: await hashSecret(pin), pinFailures: 0, lockedUntil: null } });
    await this.auth.revokeAll(id);
    await this.audit.log(actor, { action: 'user.pin-reset', entity: 'User', entityId: id, cinemaId: target.cinemaId });
    return { id, pin: true };
  }

  async setActive(actor: Principal, id: string, active: boolean) {
    const target = await this.manageable(actor, id);
    if (target.id === actor.id) throw forbidden('Não podes desactivar a tua própria conta.');
    await this.prisma.user.update({ where: { id }, data: { active } });
    if (!active) await this.auth.revokeAll(id);
    await this.audit.log(actor, {
      action: active ? 'user.activated' : 'user.deactivated',
      entity: 'User',
      entityId: id,
      before: { active: target.active },
      after: { active },
      cinemaId: target.cinemaId,
    });
    return { id, active };
  }

  /** Desbloqueia depois de 5 tentativas falhadas (RN-81, PIN cap. 12). */
  async unlock(actor: Principal, id: string) {
    const target = await this.manageable(actor, id);
    await this.prisma.user.update({ where: { id }, data: { pinFailures: 0, lockedUntil: null } });
    await this.audit.log(actor, { action: 'user.unlocked', entity: 'User', entityId: id, before: { lockedUntil: target.lockedUntil }, cinemaId: target.cinemaId });
    return { id, locked: false };
  }

  /** Cinema a gravar para este perfil; recusa o que o actor não pode atribuir. */
  private async allowedAssignment(actor: Principal, role: Role, cinemaId?: string): Promise<string | null> {
    if (actor.role === 'MANAGER') {
      if (!MANAGER_MANAGES.includes(role)) throw forbidden('O gestor só cria porteiros, bar e bilheteira.');
      if (cinemaId && cinemaId !== actor.cinemaId) throw forbidden('Só podes gerir o teu cinema.');
      return actor.cinemaId;
    }
    if (actor.role !== 'ADMIN') throw forbidden();
    if (role === 'ADMIN') return null;
    if (!cinemaId) throw new BusinessError('CINEMA_REQUIRED', 'Escolhe o cinema deste funcionário.');
    if (!(await this.prisma.cinema.findUnique({ where: { id: cinemaId } }))) throw notFound('Cinema');
    return cinemaId;
  }

  /** O funcionário que o actor pode gerir (ou ver, com `readOnly`). Fora do alcance = 404. */
  private async manageable(actor: Principal, id: string, readOnly = false) {
    const target = await this.prisma.user.findUnique({
      where: { id },
      include: { cinema: { select: { id: true, name: true } }, refreshTokens: { orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } } },
    });
    if (!target || target.role === 'CUSTOMER' || target.deletedAt) throw notFound('Funcionário');
    if (actor.role === 'ADMIN') return target;
    if (target.cinemaId !== actor.cinemaId) throw notFound('Funcionário');
    if (!readOnly && !MANAGER_MANAGES.includes(target.role)) throw forbidden('Só o administrador gere gestores.');
    return target;
  }

  private userView(actor: Principal, u: User & { cinema: { id: string; name: string } | null; refreshTokens: { createdAt: Date }[] }) {
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      phone: u.phone,
      role: u.role,
      cinema: u.cinema,
      active: u.active,
      hasPin: Boolean(u.pinHash),
      hasPassword: Boolean(u.passwordHash),
      lockedUntil: u.lockedUntil && u.lockedUntil > new Date() ? u.lockedUntil : null,
      lastLoginAt: u.refreshTokens[0]?.createdAt ?? null,
      createdAt: u.createdAt,
      canManage: actor.role === 'ADMIN' ||MANAGER_MANAGES.includes(u.role) && u.cinemaId === actor.cinemaId,
    };
  }
}
