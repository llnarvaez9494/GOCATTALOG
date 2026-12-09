import { healthStatusSchema, type HealthStatus } from '@gocattalog/domain';

import { publicProcedure, router } from './trpc';

export const appRouter = router({
  health: publicProcedure.output(healthStatusSchema).query((): HealthStatus => ({
    status: 'ok',
    service: 'web',
    timestamp: new Date().toISOString(),
  })),
});

/** Tipo del router: lo importarán los clientes tRPC (web y mobile). */
export type AppRouter = typeof appRouter;
