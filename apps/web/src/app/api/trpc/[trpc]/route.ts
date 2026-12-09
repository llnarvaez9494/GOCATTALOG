import { fetchRequestHandler } from '@trpc/server/adapters/fetch';

import { appRouter } from '@/server/router';
import { getServices } from '@/server/services';
import { createContext } from '@/server/trpc';

/** postgres-js necesita el runtime de Node (no Edge). */
export const runtime = 'nodejs';

function handler(req: Request) {
  return fetchRequestHandler({
    endpoint: '/api/trpc',
    req,
    router: appRouter,
    createContext: () => createContext(getServices, req),
  });
}

export { handler as GET, handler as POST };
