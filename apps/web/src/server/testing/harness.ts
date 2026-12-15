import {
  createAI,
  createMemoryCostRecorder,
  createMemoryStorage,
  createStubEmbedding,
  silentLogger,
  type CostEntry,
} from '@gocattalog/ai-provider';
import { schema } from '@gocattalog/db';
import { createTestDb, migrateUp, seed, SEED_IDS, type TestDb } from '@gocattalog/db/testing';
import type { UserRole } from '@gocattalog/domain';
import { TRPCError } from '@trpc/server';
import { expect } from 'vitest';

import { createMemoryAssetStorage, MEMORY_EVIDENCE_PREFIX } from '../assets';
import { createFinderDetector } from '../finder-detection';
import { createFinderReplacer } from '../finder-replace';
import { createMemorySpacePhotoStorage } from '../space-photos-storage';
import { createMemoryMailer, type OutgoingEmail } from '../notify';
import { createSimulatedPaymentGateway } from '../payments';
import { createImportDispatcherFor, MEMORY_IMPORT_PREFIX } from '../catalog-import/setup';
import { FakeAuthProvider } from '../auth/fake-provider';
import { appRouter } from '../router';
import { createCallerFactory, type Services } from '../trpc';

export const PASSWORD = 'Contraseña-segura-123';
/** Secreto HMAC solo para tests (en producción: AUTH_HASH_SECRET). */
export const TEST_HASH_SECRET = 'test-secret-de-al-menos-32-caracteres!!';

/** Correos de los usuarios del seed (packages/db/src/seed/data.ts). */
export const SEED_EMAILS = {
  admin: 'admin@gocattalog.example.com',
  manufacturer: 'ops@northbeam.example.com',
  dealer: 'sales@atlasdealers.example.com',
  designer: 'maria@studio-lumen.example.com',
} as const satisfies Record<UserRole, string>;

export const RIVAL = {
  tenantId: '0a000000-0000-4000-8000-00000000000b',
  userId: '0b000000-0000-4000-8000-00000000000b',
  email: 'ops@rival-mfg.example.com',
} as const;

export interface Harness {
  t: TestDb;
  auth: FakeAuthProvider;
  services: Services;
  clock: { now: Date };
  /** Correos "enviados" (mailer en memoria). */
  sentEmails: OutgoingEmail[];
  /** Registros de costo de IA (memoria; en producción van a image_generations). */
  aiCosts: CostEntry[];
  /** Cliente tRPC del lado servidor con el token y la IP indicados. */
  caller: (token?: string | null, ip?: string) => ReturnType<typeof createCaller>;
  tokenFor: (email: string) => string;
  close: () => Promise<void>;
}

const createCaller = createCallerFactory(appRouter);

/**
 * Base efímera migrada + seed + proveedor de identidad falso con cuentas verificadas para
 * los 4 usuarios del seed y un segundo fabricante ("rival") en otro tenant.
 */
export async function createHarness(): Promise<Harness> {
  const t = await createTestDb();
  await migrateUp(t.ex);
  await seed(t.db);

  await t.db.insert(schema.tenants).values({
    id: RIVAL.tenantId,
    name: 'Rival Manufacturing (test)',
    contactEmail: RIVAL.email,
  });
  await t.db.insert(schema.users).values({
    id: RIVAL.userId,
    tenantId: RIVAL.tenantId,
    role: 'manufacturer',
    email: RIVAL.email,
    emailDomain: 'rival-mfg.example.com',
  });

  const auth = new FakeAuthProvider();
  for (const email of [...Object.values(SEED_EMAILS), RIVAL.email]) {
    auth.addAccount(email, PASSWORD, true);
  }

  const clock = { now: new Date('2026-12-09T15:00:00Z') };
  const mailer = createMemoryMailer();
  const aiRecorder = createMemoryCostRecorder();
  const replaceStorage = createMemoryStorage();
  const importFiles = createMemoryAssetStorage(MEMORY_IMPORT_PREFIX);
  const services: Services = {
    db: t.db,
    auth,
    now: () => clock.now,
    hashSecret: TEST_HASH_SECRET,
    assets: createMemoryAssetStorage(),
    importFiles,
    imports: createImportDispatcherFor({
      db: t.db,
      files: importFiles,
      now: () => clock.now,
      env: {},
      quiet: true,
    }),
    evidenceFiles: createMemoryAssetStorage(MEMORY_EVIDENCE_PREFIX),
    spacePhotos: createMemorySpacePhotoStorage({
      secret: TEST_HASH_SECRET,
      now: () => clock.now,
    }),
    // Stub de IA sin latencia; el costo de cada llamada queda en `aiCosts`.
    finderDetector: createFinderDetector(
      createAI({
        env: { AI_STUB_LATENCY_MS: '0' },
        recorder: aiRecorder,
        storage: createMemoryStorage(),
        logger: silentLogger,
      }),
      'stub',
    ),
    // Replace: stub sin latencia; su costo SÍ va a image_generations (los tests lo verifican).
    finderReplacer: createFinderReplacer(
      createAI({
        db: t.db,
        env: { AI_STUB_LATENCY_MS: '0' },
        storage: replaceStorage,
        logger: silentLogger,
      }),
      replaceStorage,
      'stub',
    ),
    // Embeddings deterministas sin red (los tests de Match siembran su catálogo).
    finderEmbedder: createStubEmbedding(),
    payments: createSimulatedPaymentGateway({ now: () => clock.now }),
    mailer,
    appUrl: 'https://app.gocattalog.test',
  };

  return {
    t,
    auth,
    services,
    clock,
    sentEmails: mailer.sent,
    aiCosts: aiRecorder.entries,
    caller: (token = null, ip = '203.0.113.10') =>
      createCaller({ services, accessToken: token, clientIp: ip }),
    tokenFor: (email) => auth.tokenFor(email),
    close: () => t.close(),
  };
}

/** Espera un TRPCError con ese código (y, opcionalmente, ese mensaje). */
export async function expectTRPCError(
  promise: Promise<unknown>,
  code: TRPCError['code'],
  message?: string | RegExp,
): Promise<void> {
  const error = await promise.then(
    () => {
      throw new Error(`Se esperaba ${code} y la llamada tuvo éxito`);
    },
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(TRPCError);
  expect((error as TRPCError).code).toBe(code);
  if (message !== undefined) expect((error as TRPCError).message).toMatch(message);
}

export { SEED_IDS };
