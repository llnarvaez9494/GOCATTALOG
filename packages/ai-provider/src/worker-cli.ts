/**
 * Proceso worker de la cola de IA: `pnpm --filter @gocattalog/ai-provider worker`.
 * Necesita REDIS_URL y DATABASE_URL (registra cada costo en image_generations).
 */
import { createDb } from '@gocattalog/db';

import { startAIWorkerFromEnv } from './client';
import { isAIError } from './errors';
import { createJsonLogger } from './logger';

const logger = createJsonLogger({ service: 'ai-worker' });

try {
  const { db, close: closeDb } = createDb(process.env.DATABASE_URL, { max: 4 });
  const handle = await startAIWorkerFromEnv({ db, logger });
  const shutdown = async (signal: string) => {
    logger.log('info', 'ai.worker.stopping', { signal });
    await handle.close();
    await closeDb();
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
} catch (error) {
  logger.log('error', 'ai.worker.start_failed', {
    code: isAIError(error) ? error.code : undefined,
    error: error instanceof Error ? error.message : String(error),
  });
  process.exit(1);
}
