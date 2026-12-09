import {
  createJobProducer,
  readAIEnv,
  silentLogger,
  type JobProducer,
  type Logger,
} from '@gocattalog/ai-provider';

import {
  markImportFailed,
  runCatalogImport,
  type CatalogImportJob,
  type ImportDeps,
} from './pipeline';

/**
 * Despacha el procesamiento de una versión subida:
 * - queue: con REDIS_URL, a la cola BullMQ `catalog-import` (lo procesa el worker);
 * - inline: sin Redis (desarrollo, demo, tests) corre en el mismo proceso, sin bloquear la subida;
 * - unavailable: sin Redis pero CATALOG_IMPORT_REQUIRE_QUEUE=1 (producción) → error, y la
 *   subida marca la versión failed/queue_unavailable en vez de procesar en el proceso web.
 */
export interface ImportDispatcher {
  readonly mode: 'queue' | 'inline' | 'unavailable';
  dispatch(job: CatalogImportJob & { retry?: number }): Promise<void>;
  /** Espera los trabajos en curso del modo inline (tests). */
  idle(): Promise<void>;
  close(): Promise<void>;
}

/**
 * Id estable del trabajo: la cola no encola dos veces el mismo id. Un reintento manual lleva
 * el número de ejecuciones previas (BullMQ guarda los fallidos 7 días y lo ignoraría).
 */
export const importJobId = (versionId: string, retry = 0) =>
  retry > 0 ? `import-${versionId}-r${String(retry)}` : `import-${versionId}`;

export function createImportDispatcher(options: {
  env?: Record<string, string | undefined>;
  deps: () => ImportDeps | Promise<ImportDeps>;
  logger?: Logger;
  /** Para tests: un productor de cola propio. */
  producer?: JobProducer<CatalogImportJob>;
}): ImportDispatcher {
  const env = readAIEnv(options.env ?? process.env);
  const logger = options.logger ?? silentLogger;

  if (options.producer || env.REDIS_URL) {
    const producer =
      options.producer ??
      createJobProducer<CatalogImportJob>({
        redisUrl: env.REDIS_URL ?? '',
        queueName: env.CATALOG_IMPORT_QUEUE_NAME,
        attempts: env.CATALOG_IMPORT_ATTEMPTS,
        backoffMs: env.AI_QUEUE_BACKOFF_MS,
        connectTimeoutMs: env.AI_QUEUE_CONNECT_TIMEOUT_MS,
        logger,
      });
    return {
      mode: 'queue',
      dispatch: (job) =>
        producer.add(
          { tenantId: job.tenantId, versionId: job.versionId },
          { jobId: importJobId(job.versionId, job.retry) },
        ),
      idle: () => Promise.resolve(),
      close: () => producer.close(),
    };
  }

  if (env.CATALOG_IMPORT_REQUIRE_QUEUE) {
    return {
      mode: 'unavailable',
      dispatch: () =>
        Promise.reject(new Error('La cola de importación no está configurada (REDIS_URL)')),
      idle: () => Promise.resolve(),
      close: () => Promise.resolve(),
    };
  }

  const running = new Set<Promise<void>>();
  return {
    mode: 'inline',
    dispatch(job) {
      const task: Promise<void> = Promise.resolve()
        .then(async () => {
          const deps = await options.deps();
          try {
            await runCatalogImport(deps, job);
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            logger.log('error', 'catalog_import.inline_error', {
              versionId: job.versionId,
              error: message,
            });
            await markImportFailed(deps.db, job, 'internal_error', message, deps.now());
          }
        })
        .catch((error: unknown) => {
          logger.log('error', 'catalog_import.inline_crash', {
            versionId: job.versionId,
            error: error instanceof Error ? error.message : String(error),
          });
        })
        .finally(() => running.delete(task));
      running.add(task);
      return Promise.resolve();
    },
    async idle() {
      while (running.size > 0) await Promise.all([...running]);
    },
    async close() {
      await this.idle();
    },
  };
}
