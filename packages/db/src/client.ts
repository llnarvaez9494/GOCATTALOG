import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

import { parseDatabaseUrl } from './env';
import * as schema from './schema';

/**
 * Tipo de base de datos que consume la app, independiente del driver: el cliente
 * postgres-js de producción y PGlite en tests encajan en el mismo tipo.
 */
export type AppDatabase = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * Cliente Drizzle para runtime. `prepare: false` es obligatorio con el pooler de Supabase
 * en modo transacción (puerto 6543), que no soporta prepared statements.
 * El rol de DATABASE_URL debe saltarse RLS (postgres/service): todas las tablas tienen RLS
 * activo sin políticas y la autorización se hace en el servidor (tRPC).
 */
export function createDb(databaseUrl: string | undefined, options: { max?: number } = {}) {
  const url = parseDatabaseUrl(databaseUrl);
  const client = postgres(url.toString(), { prepare: false, max: options.max ?? 10 });
  const db = drizzle({ client, schema }) as unknown as AppDatabase;
  return { db, close: () => client.end() };
}
