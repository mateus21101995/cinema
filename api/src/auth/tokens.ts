import { createHash, randomBytes } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import { requireSecret } from '../common/env.js';
import type { Principal } from './principal.js';

export const ACCESS_TTL_SECONDS = 15 * 60; // cap. 9
const ISSUER = 'zap-cinemas';
const key = () => new TextEncoder().encode(requireSecret('JWT_SECRET'));

export async function signAccess(p: Principal) {
  return new SignJWT({ role: p.role, cin: p.cinemaId, post: p.post, room: p.roomId, aud: p.audience })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(p.id)
    .setIssuer(ISSUER)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TTL_SECONDS}s`)
    .sign(key());
}

export async function verifyAccess(token: string): Promise<Principal | null> {
  try {
    const { payload } = await jwtVerify(token, key(), { issuer: ISSUER, algorithms: ['HS256'] });
    return {
      id: payload.sub!,
      role: payload.role as Principal['role'],
      cinemaId: (payload.cin as string | null) ?? null,
      post: payload.post as string | undefined,
      roomId: (payload.room as string | null | undefined) ?? null,
      audience: payload.aud as Principal['audience'],
    };
  } catch {
    return null;
  }
}

/** Refresh tokens são aleatórios; na base de dados só fica o hash. */
export const newRefreshToken = () => randomBytes(32).toString('base64url');
export const hashToken = (token: string) =>
  createHash('sha256').update(`${requireSecret('JWT_REFRESH_SECRET')}:${token}`).digest('base64url');
