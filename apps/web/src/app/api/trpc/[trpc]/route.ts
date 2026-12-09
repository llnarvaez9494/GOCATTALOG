import { fetchRequestHandler } from '@trpc/server/adapters/fetch';

import { isDemoMode, getDemoServices } from '@/server/demo';
import { appRouter } from '@/server/router';
import { getServices } from '@/server/services';
import { createContext, type Services } from '@/server/trpc';

/** postgres-js necesita el runtime de Node (no Edge). */
export const runtime = 'nodejs';

async function handler(req: Request) {
  // Producción: servicios perezosos (health responde sin base ni Supabase configurados).
  // Modo demo local: PGlite + auth falso, creados una vez por proceso.
  let resolve: () => Services = getServices;
  if (isDemoMode()) {
    const demo = await getDemoServices();
    resolve = () => demo;
  }
  return fetchRequestHandler({
    endpoint: '/api/trpc',
    req,
    router: appRouter,
    createContext: () => createContext(resolve, req),
  });
}

export { handler as GET, handler as POST };
