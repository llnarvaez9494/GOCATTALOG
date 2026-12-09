import { createServer } from 'node:net';

import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, describe, expect, it } from 'vitest';

import { createAI } from './client';
import { createMemoryCostRecorder } from './cost';
import { AIError } from './errors';
import { createMemoryLogger, silentLogger } from './logger';
import {
  createAIQueueProducer,
  deadLetterQueueName,
  startAIWorker,
  type DeadLetter,
} from './queue';
import type { AIJobData, AIJobResult } from './types';
import { SCOPE } from './testing';

const job: AIJobData = {
  operation: 'detect_objects',
  scope: SCOPE,
  args: { imageUrl: 'https://img.example.com/room.jpg', labels: ['sofa'] },
};

/** Un puerto local en el que nadie escucha (Redis "caído"). */
async function deadPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const address = server.address();
  await new Promise<void>((r) =>
    server.close(() => {
      r();
    }),
  );
  return typeof address === 'object' && address ? address.port : 1;
}

describe('cola sin Redis: falla de forma elegante', () => {
  it('sin REDIS_URL las operaciones corren en el proceso (desarrollo) y se avisa en el log', async () => {
    const logger = createMemoryLogger();
    const ai = createAI({
      env: { AI_STUB_LATENCY_MS: '0', AI_STORAGE: 'memory' },
      recorder: createMemoryCostRecorder(),
      logger,
    });
    expect(ai.mode).toBe('inline');
    expect(logger.events.map((e) => e.event)).toContain('ai.queue.disabled');
    await expect(ai.forScope(SCOPE).detectObjects('x', ['sofa'])).resolves.toHaveLength(1);
  });

  it('con AI_REQUIRE_QUEUE y sin REDIS_URL: error tipado AI_QUEUE_UNAVAILABLE, no un crash', async () => {
    const ai = createAI({
      env: { AI_REQUIRE_QUEUE: 'true' },
      recorder: createMemoryCostRecorder(),
      logger: silentLogger,
    });
    expect(ai.mode).toBe('unavailable');
    const error = await ai.run(job).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AIError);
    expect((error as AIError).code).toBe('AI_QUEUE_UNAVAILABLE');
  });

  it('REDIS_URL configurado pero caído: AI_QUEUE_UNAVAILABLE en segundos, sin colgarse', async () => {
    const port = await deadPort();
    const producer = createAIQueueProducer({
      redisUrl: `redis://127.0.0.1:${String(port)}`,
      queueName: 'ai-test-down',
      attempts: 1,
      backoffMs: 10,
      connectTimeoutMs: 500,
      jobTimeoutMs: 1000,
      logger: silentLogger,
    });
    const started = Date.now();
    const error = await producer.enqueue(job).catch((e: unknown) => e);
    expect(Date.now() - started).toBeLessThan(5000);
    expect((error as AIError).code).toBe('AI_QUEUE_UNAVAILABLE');
    await producer.close();
  });
});

/**
 * BullMQ necesita Redis real (scripts Lua). En CI corre contra el servicio `redis`
 * (TEST_REDIS_URL); en local, sin Redis, estos tests se saltan.
 */
const REDIS = process.env.TEST_REDIS_URL;

describe.skipIf(!REDIS)('cola BullMQ + Redis (reintentos y dead-letter queue)', () => {
  const closers: (() => Promise<void>)[] = [];
  afterAll(async () => {
    for (const close of closers.reverse()) await close();
  });

  async function setup(execute: (data: AIJobData) => Promise<AIJobResult>, attempts = 3) {
    const queueName = `ai-test-${Math.random().toString(36).slice(2, 10)}`;
    const logger = createMemoryLogger();
    const settings = {
      redisUrl: REDIS ?? '',
      queueName,
      attempts,
      backoffMs: 20,
      connectTimeoutMs: 3000,
      jobTimeoutMs: 15_000,
      logger,
    };
    const worker = await startAIWorker({ ...settings, concurrency: 2, execute });
    const producer = createAIQueueProducer(settings);
    const conn = new Redis(REDIS ?? '', { maxRetriesPerRequest: null });
    const dlq = new Queue<DeadLetter>(deadLetterQueueName(queueName), { connection: conn });
    closers.push(async () => {
      await producer.close();
      await worker.close();
      await dlq.obliterate({ force: true });
      await dlq.close();
      conn.disconnect();
    });
    const deadLetters = async () => {
      for (let i = 0; i < 50; i++) {
        const jobs = await dlq.getJobs(['waiting', 'completed', 'delayed']);
        if (jobs.length > 0) return jobs.map((j) => j.data);
        await new Promise((r) => setTimeout(r, 100));
      }
      return [];
    };
    return { producer, logger, deadLetters };
  }

  it('encola, ejecuta en el worker y devuelve el resultado', async () => {
    const { producer } = await setup((data) =>
      Promise.resolve({ value: data.operation, provider: 'stub', costUsd: 0.002, cached: false }),
    );
    await expect(producer.enqueue(job)).resolves.toEqual({
      value: 'detect_objects',
      provider: 'stub',
      costUsd: 0.002,
      cached: false,
    });
  });

  it('un error transitorio se reintenta con backoff exponencial y luego funciona', async () => {
    let calls = 0;
    const { producer } = await setup(() => {
      calls++;
      if (calls < 3) return Promise.reject(new AIError('AI_PROVIDER_ERROR', 'HTTP 503'));
      return Promise.resolve({ value: 'ok', provider: 'stub', costUsd: 0, cached: false });
    });
    await expect(producer.enqueue(job)).resolves.toMatchObject({ value: 'ok' });
    expect(calls).toBe(3);
  });

  it('al agotar los reintentos el job queda en la dead-letter queue con el motivo', async () => {
    let calls = 0;
    const { producer, deadLetters, logger } = await setup(() => {
      calls++;
      return Promise.reject(new AIError('AI_PROVIDER_ERROR', 'flux: HTTP 503 upstream'));
    }, 3);
    const error = await producer.enqueue(job).catch((e: unknown) => e);
    expect((error as AIError).code).toBe('AI_JOB_FAILED');
    expect(calls).toBe(3);
    const [letter] = await deadLetters();
    expect(letter).toMatchObject({
      reason: 'flux: HTTP 503 upstream',
      attemptsMade: 3,
      unrecoverable: false,
      data: job,
    });
    expect(logger.events.filter((e) => e.event === 'ai.job.retry')).toHaveLength(2);
    expect(logger.events.filter((e) => e.event === 'ai.job.dead')).toHaveLength(1);
  });

  it('un error no reintentable (moderación, 4xx) va directo a la dead-letter queue', async () => {
    let calls = 0;
    const { producer, deadLetters } = await setup(() => {
      calls++;
      return Promise.reject(
        new AIError('AI_PROVIDER_REJECTED', 'flux: Content Moderated', { retryable: false }),
      );
    }, 4);
    await producer.enqueue(job).catch(() => undefined);
    expect(calls).toBe(1);
    const [letter] = await deadLetters();
    expect(letter).toMatchObject({
      reason: 'AI_PROVIDER_REJECTED: flux: Content Moderated',
      attemptsMade: 1,
      unrecoverable: true,
    });
  });
});
