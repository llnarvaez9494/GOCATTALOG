import { healthStatusSchema, type HealthStatus } from '@gocattalog/domain';

import { adminRouter } from './routers/admin';
import { authRouter } from './routers/auth';
import { catalogRouter } from './routers/catalog';
import { designerLinksRouter } from './routers/designer-links';
import { catalogAdminRouter } from './routers/catalog-admin';
import { catalogImportRouter } from './routers/catalog-import';
import { onboardingRouter } from './routers/onboarding';
import { tenantRouter } from './routers/tenant';
import { publicProcedure, router } from './trpc';

export const appRouter = router({
  health: publicProcedure.output(healthStatusSchema).query((): HealthStatus => ({
    status: 'ok',
    service: 'web',
    timestamp: new Date().toISOString(),
  })),
  auth: authRouter,
  designerLinks: designerLinksRouter,
  admin: adminRouter,
  catalog: catalogRouter,
  tenant: tenantRouter,
  onboarding: onboardingRouter,
  catalogAdmin: catalogAdminRouter,
  catalogImport: catalogImportRouter,
});

/** Tipo del router: lo importarán los clientes tRPC (web y mobile). */
export type AppRouter = typeof appRouter;
