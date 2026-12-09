import { initTRPC } from '@trpc/server';

/** Contexto por request. El tenant se resolverá aquí cuando exista autenticación. */
export function createContext({ req }: { req: Request }) {
  return { headers: req.headers };
}

export type Context = ReturnType<typeof createContext>;

const t = initTRPC.context<Context>().create();

export const router = t.router;
export const publicProcedure = t.procedure;
