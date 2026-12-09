import type { Sql, TransactionSql } from 'postgres';

/**
 * Interfaz mínima que necesita el runner de migraciones. Permite usar el mismo código
 * contra Postgres real (postgres-js: Supabase, CI) y contra PGlite (tests locales).
 */
export interface Executor {
  /** Ejecuta una o varias sentencias SQL sin parámetros (protocolo simple). */
  exec(sql: string): Promise<void>;
  /** Consulta parametrizada ($1, $2…). */
  query<T extends Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Ejecuta `fn` dentro de una transacción (COMMIT al terminar, ROLLBACK si lanza). */
  transaction<R>(fn: (tx: Executor) => Promise<R>): Promise<R>;
}

export function postgresExecutor(sql: Sql | TransactionSql): Executor {
  return {
    async exec(text) {
      await sql.unsafe(text).simple();
    },
    async query<T extends Record<string, unknown>>(text: string, params: unknown[] = []) {
      const rows = await sql.unsafe(text, params as never[]);
      return rows as unknown as T[];
    },
    async transaction<R>(fn: (tx: Executor) => Promise<R>): Promise<R> {
      if (!('begin' in sql)) {
        throw new Error('Transacciones anidadas no soportadas por el runner');
      }
      let result: R | undefined;
      await sql.begin(async (tx) => {
        result = await fn(postgresExecutor(tx));
      });
      return result as R;
    },
  };
}
