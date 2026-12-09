import { Queue, QueueEvents, UnrecoverableError, Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';

import { AIError, errorMessage, isAIError, queueUnavailable } from './errors';
import type { Logger } from './logger';
import type { AIJobData, AIJobResult } from './types';

export interface QueueSettings {
  redisUrl: string;
  queueName: string;
  attempts: number;
  backoffMs: number;
  connectTimeoutMs: number;
  jobTimeoutMs: number;
  logger: Logger;
}

/** Lo que queda en la dead-letter queue: el job original + por qué murió. */
export interface DeadLetter {
  jobId: string | undefined;
  queue: string;
  data: AIJobData;
  reason: string;
  attemptsMade: number;
  unrecoverable: boolean;
  failedAt: string;
}

export const deadLetterQueueName = (queueName: string) => `${queueName}-dlq`;

/**
 * Conexión a Redis que no se cuelga: si Redis no responde en `connectTimeoutMs`, la cola se
 * declara no disponible (AI_QUEUE_UNAVAILABLE) en lugar de encolar en memoria para siempre.
 */
export async function connectRedis(
  url: string,
  options: { blocking: boolean; connectTimeoutMs: number; logger: Logger; role: string },
): Promise<Redis> {
  const redis = new Redis(url, {
    lazyConnect: true,
    // BullMQ exige null en conexiones bloqueantes (Worker, QueueEvents).
    maxRetriesPerRequest: options.blocking ? null : 1,
    enableOfflineQueue: options.blocking,
    connectTimeout: options.connectTimeoutMs,
    retryStrategy: (times: number) => Math.min(times * 250, 2000),
  });
  let lastError = '';
  redis.on('error', (error: unknown) => {
    const message = errorMessage(error);
    if (message === lastError) return; // un evento por causa, no uno por reintento
    lastError = message;
    options.logger.log('warn', 'ai.redis.error', { role: options.role, error: message });
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      redis.connect(),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`sin respuesta en ${String(options.connectTimeoutMs)} ms`));
        }, options.connectTimeoutMs);
      }),
    ]);
  } catch (error) {
    redis.disconnect();
    throw queueUnavailable(`Redis (${options.role}) ${errorMessage(error)}`, error);
  } finally {
    clearTimeout(timer);
  }
  return redis;
}

/** Productor: encola la operación y espera su resultado (con timeout). */
export interface AIQueueProducer {
  enqueue(data: AIJobData): Promise<AIJobResult>;
  close(): Promise<void>;
}

export function createAIQueueProducer(settings: QueueSettings): AIQueueProducer {
  let ready: Promise<{
    queue: Queue<AIJobData, AIJobResult>;
    events: QueueEvents;
    conns: Redis[];
  }> | null = null;

  const open = () => {
    ready ??= (async () => {
      const [conn, eventsConn] = await Promise.all([
        connectRedis(settings.redisUrl, { ...settings, blocking: false, role: 'producer' }),
        connectRedis(settings.redisUrl, { ...settings, blocking: true, role: 'events' }),
      ]);
      const queue = new Queue<AIJobData, AIJobResult>(settings.queueName, { connection: conn });
      const events = new QueueEvents(settings.queueName, { connection: eventsConn });
      await events.waitUntilReady();
      return { queue, events, conns: [conn, eventsConn] };
    })().catch((error: unknown) => {
      ready = null; // el próximo intento vuelve a probar la conexión
      throw error;
    });
    return ready;
  };

  return {
    async enqueue(data) {
      const { queue, events } = await open();
      let job: Job<AIJobData, AIJobResult>;
      try {
        job = await queue.add(data.operation, data, {
          attempts: settings.attempts,
          backoff: { type: 'exponential', delay: settings.backoffMs },
          removeOnComplete: { age: 3600, count: 1000 },
          removeOnFail: { age: 7 * 24 * 3600 },
        });
      } catch (error) {
        throw queueUnavailable(`no se pudo encolar (${errorMessage(error)})`, error);
      }
      settings.logger.log('info', 'ai.job.enqueued', {
        jobId: job.id,
        operation: data.operation,
        tenantId: data.scope.tenantId,
      });
      try {
        return await job.waitUntilFinished(events, settings.jobTimeoutMs);
      } catch (error) {
        const message = errorMessage(error);
        if (/timed out|ttl/i.test(message)) {
          throw new AIError('AI_TIMEOUT', `El job ${String(job.id)} no terminó a tiempo`, {
            retryable: false,
            cause: error,
            details: { jobId: job.id },
          });
        }
        throw new AIError('AI_JOB_FAILED', message, {
          retryable: false,
          cause: error,
          details: { jobId: job.id },
        });
      }
    },
    async close() {
      if (!ready) return;
      const opened = await ready.catch(() => null);
      ready = null;
      if (!opened) return;
      await opened.events.close();
      await opened.queue.close();
      for (const c of opened.conns) c.disconnect();
    },
  };
}

export interface AIWorkerHandle {
  worker: Worker<AIJobData, AIJobResult>;
  deadLetters: Queue<DeadLetter>;
  close(): Promise<void>;
}

/**
 * Worker: ejecuta cada job; los errores reintentables se reintentan con backoff exponencial;
 * los no reintentables (4xx, moderación) y los que agotan intentos van a la dead-letter queue
 * con el motivo.
 */
export async function startAIWorker(
  settings: QueueSettings & {
    concurrency: number;
    execute: (data: AIJobData, meta: { jobId?: string; attempt: number }) => Promise<AIJobResult>;
  },
): Promise<AIWorkerHandle> {
  const [workerConn, dlqConn] = await Promise.all([
    connectRedis(settings.redisUrl, { ...settings, blocking: true, role: 'worker' }),
    connectRedis(settings.redisUrl, { ...settings, blocking: false, role: 'dead-letter' }),
  ]);
  const dlqName = deadLetterQueueName(settings.queueName);
  const deadLetters = new Queue<DeadLetter>(dlqName, { connection: dlqConn });
  const { logger } = settings;

  const worker = new Worker<AIJobData, AIJobResult>(
    settings.queueName,
    async (job) => {
      try {
        return await settings.execute(job.data, {
          ...(job.id ? { jobId: job.id } : {}),
          attempt: job.attemptsMade + 1,
        });
      } catch (error) {
        if (isAIError(error) && !error.retryable) {
          throw new UnrecoverableError(`${error.code}: ${error.message}`);
        }
        throw error;
      }
    },
    { connection: workerConn, concurrency: settings.concurrency },
  );

  worker.on('failed', (job, error) => {
    if (!job) return;
    const unrecoverable = error.name === 'UnrecoverableError';
    const final = unrecoverable || job.attemptsMade >= (job.opts.attempts ?? 1);
    logger.log(final ? 'error' : 'warn', final ? 'ai.job.dead' : 'ai.job.retry', {
      jobId: job.id,
      operation: job.data.operation,
      attemptsMade: job.attemptsMade,
      error: error.message,
    });
    if (!final) return;
    const letter: DeadLetter = {
      jobId: job.id,
      queue: settings.queueName,
      data: job.data,
      reason: error.message,
      attemptsMade: job.attemptsMade,
      unrecoverable,
      failedAt: new Date().toISOString(),
    };
    deadLetters
      .add('dead-letter', letter, { removeOnComplete: false, removeOnFail: false })
      .catch((e: unknown) => {
        logger.log('error', 'ai.dlq.write_failed', { jobId: job.id, error: errorMessage(e) });
      });
  });
  worker.on('completed', (job) => {
    logger.log('info', 'ai.job.completed', { jobId: job.id, operation: job.data.operation });
  });
  worker.on('error', (error) => {
    logger.log('error', 'ai.worker.error', { error: error.message });
  });
  await worker.waitUntilReady();
  logger.log('info', 'ai.worker.started', { queue: settings.queueName, dlq: dlqName });

  return {
    worker,
    deadLetters,
    async close() {
      await worker.close();
      await deadLetters.close();
      workerConn.disconnect();
      dlqConn.disconnect();
    },
  };
}
