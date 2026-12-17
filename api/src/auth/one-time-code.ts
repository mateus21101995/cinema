import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { RedisService } from '../infra/redis.service.js';

const TTL_SECONDS = 10 * 60;
const MAX_ATTEMPTS = 5;
const digest = (code: string) => createHash('sha256').update(code).digest();

/** Códigos de 6 dígitos (entrada por SMS, confirmação de email). Guardados só como hash. */
@Injectable()
export class OneTimeCodes {
  constructor(private readonly redis: RedisService) {}

  async issue(purpose: string, subject: string) {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.redis.client.set(this.key(purpose, subject), `0:${digest(code).toString('base64')}`, 'EX', TTL_SECONDS);
    return code;
  }

  /** Cada código serve uma vez; ao fim de 5 erros deixa de valer. */
  async consume(purpose: string, subject: string, code: string) {
    const key = this.key(purpose, subject);
    const stored = await this.redis.client.get(key);
    if (!stored) return false;
    const [attempts, hash] = stored.split(':');
    const ok = /^\d{6}$/.test(code) && timingSafeEqual(Buffer.from(hash, 'base64'), digest(code));
    if (ok || Number(attempts) + 1 >= MAX_ATTEMPTS) await this.redis.client.del(key);
    else await this.redis.client.set(key, `${Number(attempts) + 1}:${hash}`, 'KEEPTTL');
    return ok;
  }

  private key(purpose: string, subject: string) {
    return `otp:${purpose}:${subject.toLowerCase()}`;
  }
}
