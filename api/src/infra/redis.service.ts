import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';

export const redisUrl = () => process.env.REDIS_URL ?? 'redis://localhost:6379';

@Injectable()
export class RedisService implements OnModuleDestroy {
  readonly client = new Redis(redisUrl());

  async onModuleDestroy() {
    await this.client.quit();
  }
}
