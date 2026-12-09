import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

import { parseDatabaseUrl } from './env';
import * as schema from './schema';

/**
 * Cliente Drizzle para runtime. `prepare: false` es obligatorio con el pooler de Supabase
 * en modo transacción (puerto 6543), que no soporta prepared statements.
 */
export function createDb(databaseUrl: string | undefined, options: { max?: number } = {}) {
  const url = parseDatabaseUrl(databaseUrl);
  const client = postgres(url.toString(), { prepare: false, max: options.max ?? 10 });
  return { db: drizzle({ client, schema }), close: () => client.end() };
}

export type Database = ReturnType<typeof createDb>['db'];
