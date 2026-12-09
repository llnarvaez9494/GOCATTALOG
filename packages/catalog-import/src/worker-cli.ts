/**
 * Worker de importación de catálogos (proceso aparte de la web):
 *   pnpm --filter @gocattalog/catalog-import worker
 * Necesita DATABASE_URL, REDIS_URL y, para leer archivos de Supabase Storage, SUPABASE_URL +
 * SUPABASE_SERVICE_ROLE_KEY. La extracción de PDF usa AI_EXTRACT_PROVIDER (stub por defecto).
 */
import {
  createJsonLogger,
  isAIError,
  readAIEnv,
  resolveExtraction,
  startJobWorker,
} from '@gocattalog/ai-provider';
import { createDb } from '@gocattalog/db';

import { isImportFailure } from './failure';
import { markImportFailed, runCatalogImport, type CatalogImportJob } from './pipeline';

const logger = createJsonLogger({ service: 'catalog-import-worker' });
const env = readAIEnv();
if (!env.REDIS_URL) {
  logger.log('error', 'catalog_import.worker.no_redis', {});
  process.exit(1);
}
const { db, close } = createDb(process.env.DATABASE_URL, { max: 4 });
const { backend: extractor } = resolveExtraction(env, { logger });
/** Bucket PRIVADO de Supabase Storage con los archivos subidos (debe coincidir con la web). */
const BUCKET = 'catalog-imports';
const base = env.SUPABASE_URL?.replace(/\/$/, '') ?? null;

/** Lectura autenticada con la service role (el bucket es privado: la URL pública no sirve). */
async function readSource(url: string): Promise<Uint8Array | null> {
  if (!base || !env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const prefix = `${base}/storage/v1/object/public/${BUCKET}/`;
  if (!url.startsWith(prefix)) return null;
  const res = await fetch(`${base}/storage/v1/object/${BUCKET}/${url.slice(prefix.length)}`, {
    headers: { authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` },
  });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`Supabase Storage: HTTP ${String(res.status)}`);
  return new Uint8Array(await res.arrayBuffer());
}

const handle = await startJobWorker<CatalogImportJob>({
  redisUrl: env.REDIS_URL,
  queueName: env.CATALOG_IMPORT_QUEUE_NAME,
  attempts: env.CATALOG_IMPORT_ATTEMPTS,
  backoffMs: env.AI_QUEUE_BACKOFF_MS,
  connectTimeoutMs: env.AI_QUEUE_CONNECT_TIMEOUT_MS,
  concurrency: env.CATALOG_IMPORT_CONCURRENCY,
  logger,
  async handle(job) {
    await runCatalogImport({ db, readSource, extractor, logger, now: () => new Date() }, job);
  },
  isRetryable: (e) => !isImportFailure(e) && (!isAIError(e) || e.retryable),
  async onDead(job, reason) {
    const aiFailure = /AI_|anthropic/i.test(reason);
    await markImportFailed(
      db,
      job,
      aiFailure ? 'extraction_unavailable' : 'internal_error',
      reason,
    );
  },
});

const shutdown = (signal: string) => {
  logger.log('info', 'catalog_import.worker.stopping', { signal });
  void handle
    .close()
    .then(close)
    .finally(() => process.exit(0));
};
process.on('SIGINT', () => {
  shutdown('SIGINT');
});
process.on('SIGTERM', () => {
  shutdown('SIGTERM');
});
