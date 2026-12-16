import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

import {
  createAI,
  createMemoryStorage,
  readAIEnv,
  resolveEmbedding,
  silentLogger,
} from '@gocattalog/ai-provider';
import { schema, type AppDatabase } from '@gocattalog/db';
import { SEED_IDS } from '@gocattalog/db/testing';

import { createMemoryAssetStorage, MEMORY_EVIDENCE_PREFIX } from './assets';
import { createFinderDetector } from './finder-detection';
import { createFinderReplacer } from './finder-replace';
import { indexCatalogEmbeddings } from './finder-match';
import { seedCartDemo } from './cart-demo';
import { seedConfiguratorDemo } from './configurator-demo';
import { createSimulatedPaymentGateway } from './payments';
import { seedFinderMatchDemo } from './finder-match-demo';
import { createMemorySpacePhotoStorage } from './space-photos-storage';
import { createMemoryMailer } from './notify';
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

/**
 * Diseñadores para probar los 4 escenarios de vínculo (Prompt 09.5) contra Northbeam:
 *  - alex   (dominio corporativo) → aprobación automática con evidencia completa
 *  - jordan (gmail)               → revisión manual
 *  - sam    (gmail)               → ya rechazado hace 16 días: puede re-solicitar corrigiendo
 *  - casey  (gmail)               → para el rechazo definitivo (fraude)
 */
export const DEMO_DESIGNERS = [
  {
    n: 1,
    email: 'alex@arcstudio.example.com',
    domain: 'arcstudio.example.com',
    name: 'Alex Rivera',
    company: 'Arc Studio',
  },
  {
    n: 2,
    email: 'jordan.designs@gmail.com',
    domain: 'gmail.com',
    name: 'Jordan Lee',
    company: 'Jordan Lee Design',
  },
  {
    n: 3,
    email: 'sam.interiors@gmail.com',
    domain: 'gmail.com',
    name: 'Sam Patel',
    company: 'Sam Patel Interiors',
  },
  {
    n: 4,
    email: 'casey.studio@gmail.com',
    domain: 'gmail.com',
    name: 'Casey Moore',
    company: 'Moore Studio',
  },
] as const;
const demoUuid = (prefix: string, n: number) =>
  `${prefix}000000-0000-4000-8000-0000000000e${String(n)}`;

const DEMO_ACCOUNTS = [
  ...DEMO_DESIGNERS.map((d) => d.email),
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
  await seedDemoDesigners(t.db);
  // Finder Match: segundo fabricante con sillas operativas + embeddings de todo el catálogo.
  const embedder = resolveEmbedding(readAIEnv(process.env), { logger: silentLogger }).backend;
  await seedFinderMatchDemo(t.db);
  // Configurador (Prompt 17): matriz de opciones de la silla Vela (antes de indexar).
  await seedConfiguratorDemo(t.db);
  await seedCartDemo(t.db);
  await indexCatalogEmbeddings(t.db, embedder);
  const auth = new FakeAuthProvider();
  for (const email of DEMO_ACCOUNTS) auth.addAccount(email, DEMO_PASSWORD, true);
  const importFiles = createMemoryAssetStorage(MEMORY_IMPORT_PREFIX);
  const now = () => new Date();
  const hashSecret = 'demo-hash-secret-solo-para-modo-local-000';
  const aiEnv = { ...process.env, REDIS_URL: undefined, AI_REQUIRE_QUEUE: undefined };
  const aiStorage = createMemoryStorage();
  const ai = createAI({ db: t.db, env: aiEnv, storage: aiStorage });
  return {
    db: t.db,
    auth,
    now,
    hashSecret,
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
    evidenceFiles: createMemoryAssetStorage(MEMORY_EVIDENCE_PREFIX),
    spacePhotos: createMemorySpacePhotoStorage({ secret: hashSecret, now }),
    // Detección en el proceso (sin Redis). Por defecto el stub (~2 s de "Analizando espacio…");
    // con AI_DETECT_PROVIDER y su clave usa el proveedor real.
    finderDetector: createFinderDetector(ai, readAIEnv(aiEnv).AI_DETECT_PROVIDER),
    // Replace: con AI_EDIT_PROVIDER=flux (y su clave en ai-provider) usa FLUX 3.1; si no, el stub (un bloque de
    // color en la zona del objeto, compuesto sobre la foto original).
    finderReplacer: createFinderReplacer(ai, aiStorage, readAIEnv(aiEnv).AI_EDIT_PROVIDER),
    finderEmbedder: embedder,
    // Compra directa con pago SIMULADO (sin proveedor real ni datos de tarjeta).
    payments: createSimulatedPaymentGateway({ now }),
    // La demo no envía correos: quedan registrados en memoria y en email_outbox.
    mailer: createMemoryMailer(),
    // Links absolutos en los correos de la demo (cotización, especialista) si se configuró.
    ...(demoAppUrl() ? { appUrl: demoAppUrl() } : {}),
  };
}

function demoAppUrl(): string | undefined {
  const raw = process.env.NEXT_PUBLIC_APP_URL;
  if (!raw) return undefined;
  try {
    return new URL(raw).origin;
  } catch {
    return undefined;
  }
}

async function seedDemoDesigners(db: AppDatabase) {
  for (const d of DEMO_DESIGNERS) {
    await db.insert(schema.users).values({
      id: demoUuid('0b', d.n),
      tenantId: null,
      role: 'designer',
      email: d.email,
      emailDomain: d.domain,
      verifiedAt: new Date('2026-11-01T15:00:00Z'),
    });
    await db.insert(schema.designers).values({
      id: demoUuid('0c', d.n),
      userId: demoUuid('0b', d.n),
      fullName: d.name,
      company: d.company,
      practiceType: 'interior_design',
      status: 'pending',
    });
  }
  // Sam: primer intento rechazado hace 16 días por evidencia incompleta → puede re-solicitar.
  const sam = DEMO_DESIGNERS[2];
  const rejectedAt = new Date(Date.now() - 16 * 24 * 60 * 60 * 1000);
  const linkId = demoUuid('0d', sam.n);
  await db.insert(schema.designerLinks).values({
    id: linkId,
    tenantId: SEED_IDS.manufacturer,
    designerId: demoUuid('0c', sam.n),
    status: 'rejected',
    attempts: 1,
    lastAttemptAt: rejectedAt,
    rejectionCodes: ['incomplete_evidence'],
    rejectionReason: 'Add your business license or a professional membership.',
    source: 'request',
    statusChangedAt: rejectedAt,
    statusChangedBy: SEED_IDS.manufacturerUser,
  });
  const profile = { fullName: sam.name, company: sam.company, practiceType: 'interior_design' };
  const [request] = await db
    .insert(schema.designerLinkRequests)
    .values({
      tenantId: SEED_IDS.manufacturer,
      linkId,
      attemptNo: 1,
      source: 'request',
      profileJson: { ...profile, email: sam.email, emailDomain: sam.domain },
      evidenceJson: [{ type: 'portfolio', url: 'https://example.com/sam-portfolio' }],
      evaluationJson: {
        decision: 'manual_review',
        corporateDomain: false,
        evidenceComplete: false,
        reasons: ['generic_email_domain', 'evidence_incomplete'],
      },
      submittedAt: rejectedAt,
    })
    .returning({ id: schema.designerLinkRequests.id });
  await db.insert(schema.designerLinkEvents).values([
    {
      tenantId: SEED_IDS.manufacturer,
      linkId,
      fromStatus: 'none',
      toStatus: 'pending',
      action: 'request',
      actorId: demoUuid('0b', sam.n),
      actorKind: 'designer',
      requestId: request?.id,
      createdAt: rejectedAt,
    },
    {
      tenantId: SEED_IDS.manufacturer,
      linkId,
      fromStatus: 'pending',
      toStatus: 'rejected',
      action: 'reject',
      actorId: SEED_IDS.manufacturerUser,
      actorKind: 'tenant',
      reasonCodes: ['incomplete_evidence'],
      note: 'Add your business license or a professional membership.',
      createdAt: rejectedAt,
    },
  ]);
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
