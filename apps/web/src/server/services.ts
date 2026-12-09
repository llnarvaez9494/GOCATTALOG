import { createDb } from '@gocattalog/db';

import { createSupabaseAuthProvider } from './auth/supabase-provider';
import { getServerEnv } from './env';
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
  const services: Services = {
    db: createDb(env.DATABASE_URL).db,
    auth: createSupabaseAuthProvider({
      url: env.SUPABASE_URL,
      anonKey: env.SUPABASE_ANON_KEY,
      serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
      emailRedirectTo: appUrl ? new URL('/auth/callback', appUrl).toString() : undefined,
    }),
    now: () => new Date(),
    hashSecret: env.AUTH_HASH_SECRET,
  };
  globalForServices.gocattalogServices = services;
  return services;
}
