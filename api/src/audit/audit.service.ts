import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { Principal } from '../auth/principal.js';
import { PrismaService } from '../infra/prisma.service.js';

type Db = Pick<PrismaService, 'auditLog'> | Prisma.TransactionClient;

/** Registo de acções sensíveis: quem, quando, o quê, valor anterior e novo (cap. 3.5, RN-46). */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async log(
    actor: Pick<Principal, 'id' | 'cinemaId'> | null,
    entry: { action: string; entity: string; entityId: string; before?: unknown; after?: unknown; reason?: string; cinemaId?: string | null },
    db: Db = this.prisma,
  ) {
    await db.auditLog.create({
      data: {
        actorId: actor?.id ?? 'system',
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId,
        before: json(entry.before),
        after: json(entry.after),
        reason: entry.reason,
        cinemaId: entry.cinemaId ?? actor?.cinemaId ?? null,
      },
    });
  }
}

const json = (v: unknown) => (v === undefined ? undefined : (JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue));
