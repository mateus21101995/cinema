import type { Role } from '@prisma/client';

/** Quem fez o pedido, a partir do token de acesso. */
export interface Principal {
  id: string;
  role: Role;
  /** Cinema dos funcionários e gestores; null para clientes e administradores. */
  cinemaId: string | null;
  /** Só nos tokens do painel /staff: posto ("Entrada Sala 3", "Bar") e sala associada. */
  post?: string;
  roomId?: string | null;
  audience: Audience;
}

/** Cada área tem o seu cookie de refresh, para um tablet do /staff não partilhar sessão com o site. */
export type Audience = 'customer' | 'backoffice' | 'staff';

export const BACKOFFICE_ROLES = ['BOX_OFFICE', 'MANAGER', 'ADMIN'] as const satisfies Role[];
export const STAFF_ROLES = ['STAFF_DOOR', 'STAFF_BAR', 'MANAGER', 'ADMIN'] as const satisfies Role[];
