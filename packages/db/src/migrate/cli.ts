import postgres from 'postgres';

import { parseDatabaseUrl } from '../env';
import { postgresExecutor } from './executor';
import { migrateDown, migrateUp, migrationStatus } from './runner';

/**
 * Uso:
 *   pnpm --filter @gocattalog/db db:migrate            # up (todas las pendientes)
 *   pnpm --filter @gocattalog/db db:migrate -- --to 1  # up hasta la versión 1
 *   pnpm --filter @gocattalog/db db:rollback           # down 1 paso
 *   pnpm --filter @gocattalog/db db:rollback -- --steps 2 | --all
 *   pnpm --filter @gocattalog/db db:status
 *
 * Usa MIGRATION_DATABASE_URL (en Supabase: session pooler, puerto 5432) y, si no existe,
 * DATABASE_URL. Los DOWN están bloqueados con NODE_ENV=production.
 */

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
}

function intFlag(args: string[], name: string): number | undefined {
  const value = flag(args, name);
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} debe ser un entero >= 0`);
  return n;
}

async function main(): Promise<void> {
  const [command = 'status', ...args] = process.argv.slice(2);
  const url = parseDatabaseUrl(process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL);
  const sql = postgres(url.toString(), { max: 1, prepare: false, onnotice: () => undefined });
  const ex = postgresExecutor(sql);

  try {
    if (command === 'up') {
      const applied = await migrateUp(ex, { to: intFlag(args, '--to') });
      console.log(applied.length ? `Aplicadas: ${applied.join(', ')}` : 'Nada pendiente.');
    } else if (command === 'down') {
      if (process.env.NODE_ENV === 'production') {
        throw new Error('DOWN bloqueado con NODE_ENV=production');
      }
      const reverted = await migrateDown(ex, {
        steps: intFlag(args, '--steps'),
        all: args.includes('--all'),
      });
      console.log(reverted.length ? `Revertidas: ${reverted.join(', ')}` : 'Nada que revertir.');
    } else if (command === 'status') {
      for (const m of await migrationStatus(ex)) {
        console.log(`${m.applied ? '[x]' : '[ ]'} ${String(m.version).padStart(4, '0')} ${m.tag}`);
      }
    } else {
      throw new Error(`Comando desconocido: ${command} (use up | down | status)`);
    }
  } finally {
    await sql.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
