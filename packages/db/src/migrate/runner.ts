import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Executor } from './executor';

/**
 * Runner de migraciones versionadas con UP y DOWN.
 *
 * - Orden: migrations/meta/_journal.json (lo escribe drizzle-kit generate).
 * - UP: migrations/<tag>.sql (generado o custom). DOWN: migrations/down/<tag>.sql (a mano).
 *   Toda migración debe tener su DOWN; si falta, el runner no arranca.
 * - Registro en public.schema_migrations con sha256 del UP: si un archivo ya aplicado
 *   cambia, el runner falla en vez de dejar la base y el código desalineados.
 * - Cada migración corre en su propia transacción con un advisory lock (dos procesos
 *   concurrentes no aplican la misma migración dos veces).
 */

/**
 * Carpeta de migraciones del paquete (packages/db/migrations), calculada al usarla. Con
 * `path.join` y no `new URL('../../migrations', …)`: un bundler (Next, modo demo) intenta
 * empaquetar las URL relativas. Dentro de un bundle quien llama pasa su lista con `loadMigrations(dir)`.
 */
export const migrationsDir = (): string =>
  join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'migrations');
export const TRACKING_TABLE = 'schema_migrations';

const ADVISORY_LOCK_KEY = 4_202_402;
const BREAKPOINT = '--> statement-breakpoint';
/** Supabase instala extensiones en `extensions`; si el esquema no existe, se ignora. */
const SEARCH_PATH = 'SET LOCAL search_path = public, extensions';

export interface Migration {
  version: number;
  tag: string;
  up: string;
  down: string;
  sha256: string;
}

export interface AppliedMigration {
  version: number;
  tag: string;
  sha256: string;
  applied_at: Date | string;
}

interface Journal {
  entries: { idx: number; tag: string }[];
}

const normalize = (sql: string) => sql.replace(/\r\n/g, '\n');

export function splitStatements(sql: string): string[] {
  return normalize(sql)
    .split(BREAKPOINT)
    .map((s) => s.trim())
    .filter((s) => s.replace(/^\s*--.*$/gm, '').trim().length > 0);
}

export function loadMigrations(dir: string = migrationsDir()): Migration[] {
  const journal = JSON.parse(readFileSync(join(dir, 'meta', '_journal.json'), 'utf8')) as Journal;
  const entries = [...journal.entries].sort((a, b) => a.idx - b.idx);

  return entries.map((entry, position) => {
    if (entry.idx !== position) {
      throw new Error(
        `Journal con huecos: se esperaba idx ${String(position)}, vino ${String(entry.idx)}`,
      );
    }
    const upPath = join(dir, `${entry.tag}.sql`);
    const downPath = join(dir, 'down', `${entry.tag}.sql`);
    if (!existsSync(downPath)) {
      throw new Error(`Falta la migración DOWN de ${entry.tag} (migrations/down/${entry.tag}.sql)`);
    }
    const up = normalize(readFileSync(upPath, 'utf8'));
    const down = normalize(readFileSync(downPath, 'utf8'));
    return {
      version: entry.idx,
      tag: entry.tag,
      up,
      down,
      sha256: createHash('sha256').update(up).digest('hex'),
    };
  });
}

export async function ensureTrackingTable(ex: Executor): Promise<void> {
  await ex.exec(`
    CREATE TABLE IF NOT EXISTS public.${TRACKING_TABLE} (
      version integer PRIMARY KEY,
      tag text NOT NULL,
      sha256 text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    );
    ALTER TABLE public.${TRACKING_TABLE} ENABLE ROW LEVEL SECURITY;
  `);
}

export async function appliedMigrations(ex: Executor): Promise<AppliedMigration[]> {
  return ex.query<AppliedMigration & Record<string, unknown>>(
    `SELECT version, tag, sha256, applied_at FROM public.${TRACKING_TABLE} ORDER BY version`,
  );
}

function verifyApplied(applied: AppliedMigration[], migrations: Migration[]): void {
  for (const row of applied) {
    const file = migrations[row.version];
    if (!file || file.tag !== row.tag) {
      throw new Error(
        `La base tiene aplicada ${row.tag} (v${String(row.version)}) pero no existe en el repo`,
      );
    }
    if (file.sha256 !== row.sha256) {
      throw new Error(`Checksum distinto para ${row.tag}: el archivo cambió después de aplicarse`);
    }
  }
}

async function runStatements(tx: Executor, sql: string): Promise<void> {
  await tx.exec(SEARCH_PATH);
  for (const statement of splitStatements(sql)) {
    await tx.exec(statement);
  }
}

export interface UpOptions {
  /** Aplica hasta esta versión (inclusive). Por defecto, todas. */
  to?: number;
  migrations?: Migration[];
}

/** Aplica las migraciones pendientes. Devuelve los tags aplicados. */
export async function migrateUp(ex: Executor, options: UpOptions = {}): Promise<string[]> {
  const migrations = options.migrations ?? loadMigrations();
  await ensureTrackingTable(ex);
  const applied = await appliedMigrations(ex);
  verifyApplied(applied, migrations);

  const appliedVersions = new Set(applied.map((m) => m.version));
  const target = options.to ?? migrations.length - 1;
  const done: string[] = [];

  for (const migration of migrations) {
    if (migration.version > target || appliedVersions.has(migration.version)) continue;
    const ran = await ex.transaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock($1)', [ADVISORY_LOCK_KEY]);
      const already = await tx.query(`SELECT 1 FROM public.${TRACKING_TABLE} WHERE version = $1`, [
        migration.version,
      ]);
      if (already.length > 0) return false;
      await runStatements(tx, migration.up);
      await tx.query(
        `INSERT INTO public.${TRACKING_TABLE} (version, tag, sha256) VALUES ($1, $2, $3)`,
        [migration.version, migration.tag, migration.sha256],
      );
      return true;
    });
    if (ran) done.push(migration.tag);
  }
  return done;
}

export interface DownOptions {
  /** Cuántas migraciones revertir (por defecto 1). */
  steps?: number;
  /** Revierte todas. Nunca contra producción. */
  all?: boolean;
  migrations?: Migration[];
}

/** Revierte las últimas migraciones aplicadas. Devuelve los tags revertidos. */
export async function migrateDown(ex: Executor, options: DownOptions = {}): Promise<string[]> {
  const migrations = options.migrations ?? loadMigrations();
  await ensureTrackingTable(ex);
  const applied = await appliedMigrations(ex);
  verifyApplied(applied, migrations);

  const steps = options.all ? applied.length : (options.steps ?? 1);
  const toRevert = [...applied].reverse().slice(0, steps);
  const done: string[] = [];

  for (const row of toRevert) {
    const migration = migrations[row.version];
    if (!migration) throw new Error(`No existe la migración v${String(row.version)}`);
    await ex.transaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock($1)', [ADVISORY_LOCK_KEY]);
      await runStatements(tx, migration.down);
      await tx.query(`DELETE FROM public.${TRACKING_TABLE} WHERE version = $1`, [
        migration.version,
      ]);
    });
    done.push(migration.tag);
  }
  return done;
}

export interface MigrationStatus {
  version: number;
  tag: string;
  applied: boolean;
}

export async function migrationStatus(
  ex: Executor,
  migrations: Migration[] = loadMigrations(),
): Promise<MigrationStatus[]> {
  await ensureTrackingTable(ex);
  const applied = await appliedMigrations(ex);
  verifyApplied(applied, migrations);
  const versions = new Set(applied.map((m) => m.version));
  return migrations.map((m) => ({
    version: m.version,
    tag: m.tag,
    applied: versions.has(m.version),
  }));
}
