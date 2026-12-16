import { healthStatusSchema, type HealthStatus } from '@gocattalog/domain';

import { adminRouter } from './routers/admin';
import { authRouter } from './routers/auth';
import { boardsRouter } from './routers/boards';
import { cartRouter } from './routers/cart';
import { catalogRouter } from './routers/catalog';
import { designerLinksRouter } from './routers/designer-links';
import { finderRouter } from './routers/finder';
import { finderMatchRouter } from './routers/finder-match';
import { finderReplaceRouter } from './routers/finder-replace';
import { catalogAdminRouter } from './routers/catalog-admin';
import { catalogImportRouter } from './routers/catalog-import';
import { notificationsRouter } from './routers/notifications';
import { onboardingRouter } from './routers/onboarding';
import { productSheetRouter } from './routers/product-sheet';
import { quotesRouter } from './routers/quotes';
import { servicePricingRouter } from './routers/service-pricing';
import { specialistRouter } from './routers/specialist';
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
  productSheet: productSheetRouter,
  tenant: tenantRouter,
  onboarding: onboardingRouter,
  catalogAdmin: catalogAdminRouter,
  catalogImport: catalogImportRouter,
  notifications: notificationsRouter,
  quotes: quotesRouter,
  finder: finderRouter,
  finderMatch: finderMatchRouter,
  finderReplace: finderReplaceRouter,
  boards: boardsRouter,
  cart: cartRouter,
  servicePricing: servicePricingRouter,
  specialist: specialistRouter,
});

/** Tipo del router: lo importarán los clientes tRPC (web y mobile). */
export type AppRouter = typeof appRouter;
