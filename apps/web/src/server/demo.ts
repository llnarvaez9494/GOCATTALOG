import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { schema } from '@gocattalog/db';

import { createMemoryAssetStorage } from './assets';
import { createImportDispatcherFor, MEMORY_IMPORT_PREFIX } from './catalog-import/setup';
import { FakeAuthProvider } from './auth/fake-provider';
import type { Services } from './trpc';

/**
 * MODO DEMO LOCAL (GOCATTALOG_DEMO=1): Postgres en memoria (PGlite, migrado + seed) y un
 * proveedor de identidad falso. Sirve para probar el producto sin Supabase ni base de datos.
 * Nunca se activa en Vercel ni sin la variable explícita; los datos se pierden al reiniciar.
 */
export const DEMO_PASSWORD = 'demo-gocattalog-2026';

/** Fabricante nuevo, sin onboarding: el que se usa para probar el wizard. */
export const DEMO_NEW_MANUFACTURER = {
  tenantId: '0a000000-0000-4000-8000-0000000000d1',
  userId: '0b000000-0000-4000-8000-0000000000d1',
  email: 'new-maker@demo.gocattalog.test',
} as const;

const DEMO_ACCOUNTS = [
  DEMO_NEW_MANUFACTURER.email,
  'ops@northbeam.example.com',
  'sales@atlasdealers.example.com',
  'maria@studio-lumen.example.com',
  'admin@gocattalog.example.com',
];

export function isDemoMode(env: Record<string, string | undefined> = process.env): boolean {
  if (env.GOCATTALOG_DEMO !== '1') return false;
  if (env.VERCEL || env.VERCEL_ENV) {
    throw new Error('GOCATTALOG_DEMO no puede activarse en Vercel');
  }
  return true;
}

/** packages/db/migrations del monorepo, buscándolo hacia arriba desde el directorio actual. */
function findMigrationsDir(): string {
  let dir = process.cwd();
  for (;;) {
    for (const candidate of [
      join(dir, 'packages', 'db', 'migrations'),
      join(dir, 'gocattalog', 'packages', 'db', 'migrations'),
    ]) {
      if (existsSync(join(candidate, 'meta', '_journal.json'))) return candidate;
    }
    const parent = dirname(dir);
    if (parent === dir) throw new Error('Modo demo: no encuentro packages/db/migrations');
    dir = parent;
  }
}

async function createDemoServices(): Promise<Services> {
  // Import dinámico: PGlite solo se carga en modo demo (no entra en el bundle normal).
  const { createTestDb, loadMigrations, migrateUp, seed } = await import('@gocattalog/db/testing');
  const t = await createTestDb();
  await migrateUp(t.ex, { migrations: loadMigrations(findMigrationsDir()) });
  await seed(t.db, { inMemoryDemo: true });
  await t.db.insert(schema.tenants).values({
    id: DEMO_NEW_MANUFACTURER.tenantId,
    name: 'New Maker Co. (demo)',
    contactEmail: DEMO_NEW_MANUFACTURER.email,
  });
  await t.db.insert(schema.users).values({
    id: DEMO_NEW_MANUFACTURER.userId,
    tenantId: DEMO_NEW_MANUFACTURER.tenantId,
    role: 'manufacturer',
    email: DEMO_NEW_MANUFACTURER.email,
    emailDomain: 'demo.gocattalog.test',
  });
  const auth = new FakeAuthProvider();
  for (const email of DEMO_ACCOUNTS) auth.addAccount(email, DEMO_PASSWORD, true);
  const importFiles = createMemoryAssetStorage(MEMORY_IMPORT_PREFIX);
  const now = () => new Date();
  return {
    db: t.db,
    auth,
    now,
    hashSecret: 'demo-hash-secret-solo-para-modo-local-000',
    assets: createMemoryAssetStorage(),
    importFiles,
    // La demo procesa siempre en el proceso (sin Redis); con la clave de Claude y
    // AI_EXTRACT_PROVIDER=anthropic usa Claude para los PDF, si no el extractor heurístico.
    imports: createImportDispatcherFor({
      db: t.db,
      files: importFiles,
      now,
      env: { ...process.env, REDIS_URL: undefined, CATALOG_IMPORT_REQUIRE_QUEUE: undefined },
    }),
  };
}

const globalForDemo = globalThis as unknown as { gocattalogDemo?: Promise<Services> };

export function getDemoServices(): Promise<Services> {
  globalForDemo.gocattalogDemo ??= createDemoServices().catch((error: unknown) => {
    // Un arranque fallido no queda cacheado: la siguiente petición lo reintenta.
    globalForDemo.gocattalogDemo = undefined;
    throw error;
  });
  return globalForDemo.gocattalogDemo;
}
