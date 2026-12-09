import { createDb } from '../client';
import { seed } from './seed';

/** Uso: pnpm --filter @gocattalog/db db:seed   (requiere migraciones aplicadas) */
async function main(): Promise<void> {
  const { db, close } = createDb(process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL, {
    max: 1,
  });
  try {
    await seed(db);
    console.log('Seed aplicado (idempotente: correrlo de nuevo no duplica filas).');
  } finally {
    await close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
