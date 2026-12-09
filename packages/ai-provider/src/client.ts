import type { AppDatabase } from '@gocattalog/db';

import { createMemoryCache, createRedisCache, type VariantCache } from './cache';
import { createDbCostRecorder, type CostRecorder } from './cost';
import { readAIEnv, type AIEnv } from './env';
import { queueUnavailable } from './errors';
import { executeOperation } from './executor';
import type { Fetch } from './http';
import { createJsonLogger, type Logger } from './logger';
import {
  connectRedis,
  createAIQueueProducer,
  startAIWorker,
  type AIQueueProducer,
  type AIWorkerHandle,
} from './queue';
import { createStorage, resolveProviders, type ResolvedProviders } from './select';
import type { ObjectStorage } from './storage';
import type { AIJobData, AIJobResult, AIProvider, AIScope } from './types';

export interface AIDeps {
  /** Variables de entorno (por defecto process.env). */
  env?: Record<string, string | undefined>;
  /** Base para registrar costos en image_generations (o un `recorder` propio). */
  db?: AppDatabase;
  recorder?: CostRecorder;
  logger?: Logger;
  storage?: ObjectStorage;
  /** Cache por variante (por defecto: Redis si hay REDIS_URL, si no memoria). */
  cache?: VariantCache;
  fetch?: Fetch;
  wait?: (ms: number) => Promise<void>;
}

function recorderFrom(deps: AIDeps): CostRecorder {
  if (deps.recorder) return deps.recorder;
  if (deps.db) return createDbCostRecorder(deps.db);
  throw new Error('createAI necesita `db` o `recorder`: toda llamada registra su costo');
}

/** Lo que ejecuta las operaciones (en el worker, o en el proceso cuando no hay cola). */
export interface AIRuntime {
  env: AIEnv;
  providers: ResolvedProviders;
  storage: ObjectStorage;
  cache: VariantCache;
  execute(data: AIJobData, meta?: { jobId?: string; attempt?: number }): Promise<AIJobResult>;
  close(): Promise<void>;
}

export async function createAIRuntime(deps: AIDeps = {}): Promise<AIRuntime> {
  const env = readAIEnv(deps.env);
  const logger = deps.logger ?? createJsonLogger();
  const storage = deps.storage ?? createStorage(env, deps.fetch);
  const providers = resolveProviders(env, {
    storage,
    logger,
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
    ...(deps.wait ? { wait: deps.wait } : {}),
  });
  let cache = deps.cache;
  let cacheConn: Awaited<ReturnType<typeof connectRedis>> | null = null;
  if (!cache) {
    if (env.REDIS_URL) {
      cacheConn = await connectRedis(env.REDIS_URL, {
        blocking: false,
        connectTimeoutMs: env.AI_QUEUE_CONNECT_TIMEOUT_MS,
        logger,
        role: 'cache',
      });
      cache = createRedisCache(cacheConn, env.AI_CACHE_TTL_SECONDS);
    } else cache = createMemoryCache();
  }
  const recorder = recorderFrom(deps);
  const resolvedCache = cache;
  return {
    env,
    providers,
    storage,
    cache: resolvedCache,
    execute: (data, meta) =>
      executeOperation(data, { ...providers, cache: resolvedCache, recorder, logger }, meta ?? {}),
    close() {
      cacheConn?.disconnect();
      return Promise.resolve();
    },
  };
}

/** Cliente para la app (tRPC): la ÚNICA puerta a la IA. */
export interface AIClient {
  /** `queue` = BullMQ + Redis; `inline` = en el proceso (sin REDIS_URL, solo desarrollo). */
  readonly mode: 'queue' | 'inline' | 'unavailable';
  /** Proveedor ligado a quien paga el costo (tenant + diseñador). */
  forScope(scope: AIScope): AIProvider;
  run(data: AIJobData): Promise<AIJobResult>;
  close(): Promise<void>;
}

export function createAI(deps: AIDeps = {}): AIClient {
  const env = readAIEnv(deps.env);
  const logger = deps.logger ?? createJsonLogger();
  let producer: AIQueueProducer | null = null;
  let runtime: Promise<AIRuntime> | null = null;
  let mode: AIClient['mode'];

  if (env.REDIS_URL) {
    mode = 'queue';
    producer = createAIQueueProducer({
      redisUrl: env.REDIS_URL,
      queueName: env.AI_QUEUE_NAME,
      attempts: env.AI_QUEUE_ATTEMPTS,
      backoffMs: env.AI_QUEUE_BACKOFF_MS,
      connectTimeoutMs: env.AI_QUEUE_CONNECT_TIMEOUT_MS,
      jobTimeoutMs: env.AI_JOB_TIMEOUT_MS,
      logger,
    });
  } else if (env.AI_REQUIRE_QUEUE) {
    mode = 'unavailable';
    logger.log('error', 'ai.queue.unavailable', { reason: 'REDIS_URL no configurado' });
  } else {
    mode = 'inline';
    logger.log('warn', 'ai.queue.disabled', {
      reason: 'REDIS_URL no configurado: las operaciones corren en el proceso, sin reintentos',
    });
  }

  const run = async (data: AIJobData): Promise<AIJobResult> => {
    if (producer) return producer.enqueue(data);
    if (mode === 'unavailable') throw queueUnavailable('REDIS_URL no configurado');
    runtime ??= createAIRuntime({ ...deps, logger });
    return (await runtime).execute(data);
  };

  return {
    mode,
    run,
    forScope(scope) {
      return {
        async detectObjects(imageUrl, labels) {
          const r = await run({
            operation: 'detect_objects',
            scope,
            args: { imageUrl, labels: [...labels] },
          });
          return r.value as Awaited<ReturnType<AIProvider['detectObjects']>>;
        },
        async segmentObject(imageUrl, boundingBox) {
          const r = await run({
            operation: 'segment_object',
            scope,
            args: { imageUrl, boundingBox },
          });
          return r.value as string;
        },
        async replaceObject(imageUrl, maskUrl, productImageUrl, options) {
          const r = await run({
            operation: 'replace_object',
            scope,
            args: { imageUrl, maskUrl, productImageUrl, options },
          });
          return r.value as string;
        },
        async chatEdit(imageUrl, instruction, context) {
          const r = await run({
            operation: 'chat_edit',
            scope,
            args: { imageUrl, instruction, ...(context ? { context } : {}) },
          });
          return r.value as string;
        },
      };
    },
    async close() {
      await producer?.close();
      if (runtime) await (await runtime).close();
    },
  };
}

/** Proceso worker: consume la cola con el runtime (proveedores + cache + costos). */
export async function startAIWorkerFromEnv(
  deps: AIDeps = {},
): Promise<AIWorkerHandle & { runtime: AIRuntime }> {
  const logger = deps.logger ?? createJsonLogger({ service: 'ai-worker' });
  const runtime = await createAIRuntime({ ...deps, logger });
  const { env } = runtime;
  if (!env.REDIS_URL) {
    await runtime.close();
    throw queueUnavailable('REDIS_URL no configurado: el worker necesita Redis');
  }
  const handle = await startAIWorker({
    redisUrl: env.REDIS_URL,
    queueName: env.AI_QUEUE_NAME,
    attempts: env.AI_QUEUE_ATTEMPTS,
    backoffMs: env.AI_QUEUE_BACKOFF_MS,
    connectTimeoutMs: env.AI_QUEUE_CONNECT_TIMEOUT_MS,
    jobTimeoutMs: env.AI_JOB_TIMEOUT_MS,
    concurrency: env.AI_QUEUE_CONCURRENCY,
    logger,
    execute: (data, meta) => runtime.execute(data, meta),
  });
  return {
    ...handle,
    runtime,
    async close() {
      await handle.close();
      await runtime.close();
    },
  };
}
