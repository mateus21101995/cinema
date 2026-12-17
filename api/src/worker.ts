import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Worker } from 'bullmq';
import { requireSecret } from './common/env.js';
import { WorkerModule } from './worker.module.js';
import { JobsService } from './jobs/jobs.service.js';
import { QUEUE, queueConnection, Queues } from './jobs/queues.js';
import { ObserveInstrument } from './observe.js';

requireSecret('TICKET_SIGNING_SECRET');
const app = await NestFactory.createApplicationContext(WorkerModule, { instrument: ObserveInstrument });
const jobs = app.get(JobsService);
const logger = new Logger('Worker');

const worker = new Worker(QUEUE, (job) => jobs.handle(job), { connection: queueConnection(), concurrency: 5 });
worker.on('failed', (job, error) => logger.error(`Tarefa ${job?.name} falhou: ${error.message}`, error.stack));
worker.on('error', (error) => logger.error(error.message));
await app.get(Queues).scheduleSweep(2_000);
logger.log('À espera de tarefas');

async function shutdown() {
  await worker.close();
  await app.close();
  process.exit(0);
}
process.once('SIGTERM', () => void shutdown());
process.once('SIGINT', () => void shutdown());
