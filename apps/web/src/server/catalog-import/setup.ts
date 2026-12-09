import {
  createJsonLogger,
  readAIEnv,
  resolveExtraction,
  silentLogger,
} from '@gocattalog/ai-provider';
import { createImportDispatcher, type ImportDispatcher } from '@gocattalog/catalog-import';
import type { AppDatabase } from '@gocattalog/db';

import type { AssetStorage } from '../assets';

/** Bucket PRIVADO de Supabase Storage para los archivos de importación (el worker usa el mismo). */
export const IMPORT_BUCKET = 'catalog-imports';
/** Prefijo de los archivos de importación en memoria (demo/tests): no los sirve /api/assets. */
export const MEMORY_IMPORT_PREFIX = 'memory://catalog-imports/';

/**
 * Despachador de importaciones: con REDIS_URL encola en BullMQ (lo procesa el worker de
 * @gocattalog/catalog-import); sin Redis procesa en el mismo proceso (desarrollo, demo, tests).
 */
export function createImportDispatcherFor(options: {
  db: AppDatabase;
  files: AssetStorage;
  now: () => Date;
  env?: Record<string, string | undefined>;
  quiet?: boolean;
}): ImportDispatcher {
  const env = options.env ?? process.env;
  const logger = options.quiet ? silentLogger : createJsonLogger({ service: 'web' });
  let extractor: ReturnType<typeof resolveExtraction>['backend'] | null = null;
  return createImportDispatcher({
    env,
    logger,
    deps: () => {
      extractor ??= resolveExtraction(readAIEnv(env), { logger }).backend;
      return {
        db: options.db,
        readSource: (url) => options.files.read(url),
        extractor,
        logger,
        now: options.now,
      };
    },
  });
}
