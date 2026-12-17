import { execSync } from 'node:child_process';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer } from '@testcontainers/redis';

const SECRETS = {
  TICKET_SIGNING_SECRET: 'segredo-de-teste'.repeat(4),
  JWT_SECRET: 'jwt-de-teste-'.repeat(4),
  JWT_REFRESH_SECRET: 'refresh-de-teste-'.repeat(3),
  PAYMENT_PROVIDER_MODE: 'mock',
  PAYMENT_EXPRESS_ENABLED: 'true',
  PAYMENT_REFERENCE_ENABLED: 'true',
  SMTP_HOST: '',
  SMS_PROVIDER: '',
};

/**
 * PostgreSQL e Redis reais e descartáveis, com as migrações aplicadas.
 * Sem Docker: definir TEST_DATABASE_URL e TEST_REDIS_URL. Cada execução usa um schema novo
 * (e2e_<data>), por isso nada do que já existe nessa base de dados é alterado.
 */
export default async function setup() {
  const external = process.env.TEST_DATABASE_URL && process.env.TEST_REDIS_URL;
  if (external) {
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('schema', `e2e_${Date.now()}`);
    Object.assign(process.env, SECRETS, { DATABASE_URL: url.toString(), REDIS_URL: process.env.TEST_REDIS_URL });
    execSync('npx prisma migrate deploy', { stdio: 'pipe' });
    return;
  }
  const [postgres, redis] = await Promise.all([
    new PostgreSqlContainer('postgres:16-alpine').start(),
    new RedisContainer('redis:7-alpine')
      .withCommand(['redis-server', '--notify-keyspace-events', 'Ex'])
      .start(),
  ]);
  Object.assign(process.env, SECRETS, { DATABASE_URL: postgres.getConnectionUri(), REDIS_URL: redis.getConnectionUrl() });
  execSync('npx prisma migrate deploy', { stdio: 'pipe' });
  return () => Promise.all([postgres.stop(), redis.stop()]);
}
