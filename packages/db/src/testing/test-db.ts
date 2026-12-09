import { randomBytes } from 'node:crypto';

import { PGlite, type PGliteInterface, type Transaction } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { drizzle as drizzlePostgres } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

import type { AppDatabase } from '../client';
import { postgresExecutor, type Executor } from '../migrate/executor';
import * as schema from '../schema';

/**
 * Base de datos efímera para tests.
 * - Por defecto: PGlite en memoria (Postgres WASM + pgvector), sin Docker ni red.
 * - Con TEST_DATABASE_URL (CI: servicio pgvector/pgvector:pg17): crea una base temporal
 *   `t_<aleatorio>` y la borra al cerrar, para probar contra Postgres real.
 */
export interface TestDb {
  kind: 'pglite' | 'postgres';
  ex: Executor;
  /** Drizzle con el esquema completo (API relacional `db.query.*` disponible). */
  db: AppDatabase;
  close(): Promise<void>;
}

export function pgliteExecutor(db: PGliteInterface | Transaction): Executor {
  return {
    async exec(text) {
      await db.exec(text);
    },
    async query<T extends Record<string, unknown>>(text: string, params: unknown[] = []) {
      return (await db.query<T>(text, params)).rows;
    },
    async transaction<R>(fn: (tx: Executor) => Promise<R>): Promise<R> {
      if (!('transaction' in db)) throw new Error('Transacciones anidadas no soportadas');
      return db.transaction((tx) => fn(pgliteExecutor(tx)));
    },
  };
}

export async function createTestDb(): Promise<TestDb> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    const pg = await PGlite.create({ extensions: { vector } });
    return {
      kind: 'pglite',
      ex: pgliteExecutor(pg),
      db: drizzlePglite({ client: pg, schema }) as unknown as AppDatabase,
      close: () => pg.close(),
    };
  }

  const name = `t_${randomBytes(6).toString('hex')}`;
  const admin = postgres(url, { max: 1, onnotice: () => undefined });
  await admin.unsafe(`CREATE DATABASE "${name}"`);
  const target = new URL(url);
  target.pathname = `/${name}`;
  const client = postgres(target.toString(), { max: 1, prepare: false, onnotice: () => undefined });

  return {
    kind: 'postgres',
    ex: postgresExecutor(client),
    db: drizzlePostgres({ client, schema }) as unknown as AppDatabase,
    async close() {
      await client.end();
      await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      await admin.end();
    },
  };
}

/** Espera que la promesa falle con un SQLSTATE concreto (23505, 23503, 23514…). */
export async function pgErrorCode(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string') return code;
    const cause = (error as { cause?: { code?: unknown } }).cause;
    if (cause && typeof cause.code === 'string') return cause.code;
    throw error;
  }
  throw new Error('Se esperaba un error de Postgres y la sentencia tuvo éxito');
}
