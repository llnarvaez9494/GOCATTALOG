import { Queue, UnrecoverableError, Worker } from 'bullmq';
import type { Redis } from 'ioredis';

import { errorMessage } from './errors';
import type { Logger } from './logger';
import { connectRedis, deadLetterQueueName } from './queue';

/**
 * Cola genérica de trabajos "dispara y olvida" (p. ej. importación de catálogos). Vive aquí
 * porque es el único paquete que puede usar BullMQ/ioredis (límite verificado en CI).
 */
export interface JobQueueSettings {
  redisUrl: string;
  queueName: string;
  attempts: number;
  backoffMs: number;
  connectTimeoutMs: number;
  logger: Logger;
}

export interface JobProducer<T> {
  readonly queueName: string;
  /** Encola sin esperar el resultado. Un mismo jobId no se encola dos veces. */
  add(data: T, opts: { jobId: string }): Promise<void>;
  close(): Promise<void>;
}

export function createJobProducer<T extends object>(settings: JobQueueSettings): JobProducer<T> {
  let ready: Promise<{ queue: Queue; conn: Redis }> | null = null;
  const open = () => {
    ready ??= (async () => {
      const conn = await connectRedis(settings.redisUrl, {
        ...settings,
        blocking: false,
        role: `${settings.queueName}-producer`,
      });
      return { queue: new Queue(settings.queueName, { connection: conn }), conn };
    })().catch((error: unknown) => {
      ready = null;
      throw error;
    });
    return ready;
  };
  return {
    queueName: settings.queueName,
    async add(data, opts) {
      const { queue } = await open();
      await queue.add(settings.queueName, data, {
        jobId: opts.jobId,
        attempts: settings.attempts,
        backoff: { type: 'exponential', delay: settings.backoffMs },
        removeOnComplete: { age: 3600, count: 1000 },
        removeOnFail: { age: 7 * 24 * 3600 },
      });
      settings.logger.log('info', 'jobs.enqueued', {
        queue: settings.queueName,
        jobId: opts.jobId,
      });
    },
    async close() {
      if (!ready) return;
      const opened = await ready.catch(() => null);
      ready = null;
      if (!opened) return;
      await opened.queue.close();
      opened.conn.disconnect();
    },
  };
}

export interface JobWorkerHandle {
  close(): Promise<void>;
}

/**
 * Worker genérico: `isRetryable(error) === false` corta los reintentos; cuando un job muere
 * (sin reintentos o agotados) se llama a `onDead` y queda en la dead-letter queue.
 */
export async function startJobWorker<T extends object>(
  settings: JobQueueSettings & {
    concurrency: number;
    handle(data: T, meta: { jobId?: string; attempt: number; maxAttempts: number }): Promise<void>;
    isRetryable(error: unknown): boolean;
    onDead(data: T, reason: string): Promise<void>;
  },
): Promise<JobWorkerHandle> {
  const { logger } = settings;
  const [workerConn, dlqConn] = await Promise.all([
    connectRedis(settings.redisUrl, {
      ...settings,
      blocking: true,
      role: `${settings.queueName}-worker`,
    }),
    connectRedis(settings.redisUrl, {
      ...settings,
      blocking: false,
      role: `${settings.queueName}-dlq`,
    }),
  ]);
  const deadLetters = new Queue(deadLetterQueueName(settings.queueName), { connection: dlqConn });

  const worker = new Worker<T>(
    settings.queueName,
    async (job) => {
      try {
        await settings.handle(job.data, {
          ...(job.id ? { jobId: job.id } : {}),
          attempt: job.attemptsMade + 1,
          maxAttempts: job.opts.attempts ?? 1,
        });
      } catch (error) {
        if (!settings.isRetryable(error)) throw new UnrecoverableError(errorMessage(error));
        throw error;
      }
    },
    { connection: workerConn, concurrency: settings.concurrency },
  );

  worker.on('failed', (job, error) => {
    if (!job) return;
    const final =
      error.name === 'UnrecoverableError' || job.attemptsMade >= (job.opts.attempts ?? 1);
    logger.log(final ? 'error' : 'warn', final ? 'jobs.dead' : 'jobs.retry', {
      queue: settings.queueName,
      jobId: job.id,
      attemptsMade: job.attemptsMade,
      error: error.message,
    });
    if (!final) return;
    settings.onDead(job.data, error.message).catch((e: unknown) => {
      logger.log('error', 'jobs.on_dead_failed', { jobId: job.id, error: errorMessage(e) });
    });
    deadLetters
      .add(
        'dead-letter',
        {
          jobId: job.id,
          data: job.data,
          reason: error.message,
          failedAt: new Date().toISOString(),
        },
        { removeOnComplete: false, removeOnFail: false },
      )
      .catch((e: unknown) => {
        logger.log('error', 'jobs.dlq_write_failed', { jobId: job.id, error: errorMessage(e) });
      });
  });
  worker.on('error', (error) => {
    logger.log('error', 'jobs.worker.error', { queue: settings.queueName, error: error.message });
  });
  await worker.waitUntilReady();
  logger.log('info', 'jobs.worker.started', { queue: settings.queueName });

  return {
    async close() {
      await worker.close();
      await deadLetters.close();
      workerConn.disconnect();
      dlqConn.disconnect();
    },
  };
}
