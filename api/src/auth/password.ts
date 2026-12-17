import { hash, verify } from '@node-rs/argon2';

// Argon2id (cap. 12). Os parâmetros por omissão da biblioteca já são Argon2id com 19 MiB e t=2.
export const hashSecret = (secret: string) => hash(secret);
export const verifySecret = (stored: string | null | undefined, secret: string) =>
  stored ? verify(stored, secret).catch(() => false) : Promise.resolve(false);
