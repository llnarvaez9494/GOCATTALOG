import {
  createAI,
  createJsonLogger,
  createStorage,
  readAIEnv,
  resolveEmbedding,
} from '@gocattalog/ai-provider';
import { createDb } from '@gocattalog/db';

import { createSupabaseAssetStorage, EVIDENCE_BUCKET } from './assets';
import { createImportDispatcherFor, IMPORT_BUCKET } from './catalog-import/setup';
import { getDemoServices, isDemoMode } from './demo';
import { createSupabaseAuthProvider } from './auth/supabase-provider';
import { getServerEnv } from './env';
import { createFinderDetector } from './finder-detection';
import { createFinderReplacer } from './finder-replace';
import { createResendMailer } from './notify';
import { createSimulatedPaymentGateway } from './payments';
import { createSupabaseSpacePhotoStorage } from './space-photos-storage';
import type { Services } from './trpc';

const globalForServices = globalThis as unknown as { gocattalogServices?: Services };

/**
 * Servicios reales de producción, creados al primer request (no al importar) y
 * reutilizados por proceso: en desarrollo, el hot reload no abre un pool nuevo cada vez.
 */
export function getServices(): Services {
  if (globalForServices.gocattalogServices) return globalForServices.gocattalogServices;
  const env = getServerEnv();
  const appUrl = env.NEXT_PUBLIC_APP_URL;
  const db = createDb(env.DATABASE_URL).db;
  const now = () => new Date();
  const importFiles = createSupabaseAssetStorage({
    url: env.SUPABASE_URL,
    serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
    bucket: IMPORT_BUCKET,
  });
  // Un solo cliente de IA: el storage de sus resultados (máscaras, renders) lo lee el Replace.
  const aiEnv = readAIEnv();
  const aiStorage = createStorage(aiEnv);
  const ai = createAI({ db, storage: aiStorage });
  const services: Services = {
    db,
    auth: createSupabaseAuthProvider({
      url: env.SUPABASE_URL,
      anonKey: env.SUPABASE_ANON_KEY,
      serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
      emailRedirectTo: appUrl ? new URL('/auth/callback', appUrl).toString() : undefined,
    }),
    now,
    hashSecret: env.AUTH_HASH_SECRET,
    assets: createSupabaseAssetStorage({
      url: env.SUPABASE_URL,
      serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
    }),
    importFiles,
    imports: createImportDispatcherFor({ db, files: importFiles, now }),
    evidenceFiles: createSupabaseAssetStorage({
      url: env.SUPABASE_URL,
      serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
      bucket: EVIDENCE_BUCKET,
    }),
    spacePhotos: createSupabaseSpacePhotoStorage({
      url: env.SUPABASE_URL,
      serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
    }),
    // Toda llamada a la IA pasa por ai-provider (cola si hay REDIS_URL) y registra su costo.
    finderDetector: createFinderDetector(ai, aiEnv.AI_DETECT_PROVIDER),
    finderReplacer: createFinderReplacer(ai, aiStorage, aiEnv.AI_EDIT_PROVIDER),
    // Sin JINA_API_KEY: stub (vectores deterministas sin significado visual), con aviso en el log.
    finderEmbedder: resolveEmbedding(readAIEnv(), { logger: createJsonLogger() }).backend,
    // Solo pago simulado y solo si se habilita explícitamente: nunca un pedido "pagado" sin pago.
    payments: env.PAYMENTS_SIMULATED === '1' ? createSimulatedPaymentGateway({ now }) : null,
    // Sin RESEND_API_KEY los correos quedan en email_outbox (pendientes), no se pierden.
    mailer:
      env.RESEND_API_KEY && env.EMAIL_FROM
        ? createResendMailer({ apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM })
        : null,
    ...(appUrl ? { appUrl } : {}),
  };
  globalForServices.gocattalogServices = services;
  return services;
}

/**
 * Servicios para un route handler: los de producción o, con GOCATTALOG_DEMO=1 en local,
 * los del modo demo (PGlite + auth falso). Ver server/demo.ts.
 */
export async function loadServices(): Promise<Services> {
  if (isDemoMode()) return getDemoServices();
  return getServices();
}
