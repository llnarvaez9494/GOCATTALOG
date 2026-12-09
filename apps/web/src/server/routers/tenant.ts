import { eq, schema } from '@gocattalog/db';
import { parseBranding, type Branding } from '@gocattalog/domain';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { finderCategoriesFor, type CategoryOption } from '../tenant-categories';
import { publicProcedure, router } from '../trpc';

const { tenants } = schema;

export interface TenantBranding {
  tenantId: string;
  name: string;
  /** Solo los campos válidos de branding_json (lo inválido se descarta, nunca se inyecta). */
  branding: Branding;
}

export const tenantRouter = router({
  /**
   * Branding público de un tenant (colores, tipografía, logo) para <TenantThemeProvider>.
   * Es público a propósito: el catálogo de un fabricante se ve con su marca antes de iniciar
   * sesión. No expone nada más del tenant (ni email, ni suscripción).
   */
  branding: publicProcedure
    .input(z.object({ tenantId: z.uuid() }))
    .query(async ({ ctx, input }): Promise<TenantBranding> => {
      const [tenant] = await ctx.services.db
        .select({ id: tenants.id, name: tenants.name, brandingJson: tenants.brandingJson })
        .from(tenants)
        .where(eq(tenants.id, input.tenantId))
        .limit(1);
      if (!tenant) throw new TRPCError({ code: 'NOT_FOUND', message: 'Tenant no encontrado' });
      return {
        tenantId: tenant.id,
        name: tenant.name,
        branding: parseBranding(tenant.brandingJson),
      };
    }),

  /**
   * Categorías que el diseñador verá en los filtros del Finder para este fabricante: las que
   * eligió en el onboarding (paso 4). Pública como el branding: no es información sensible.
   */
  categories: publicProcedure
    .input(z.object({ tenantId: z.uuid() }))
    .query(async ({ ctx, input }): Promise<CategoryOption[]> => {
      const [tenant] = await ctx.services.db
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.id, input.tenantId))
        .limit(1);
      if (!tenant) throw new TRPCError({ code: 'NOT_FOUND', message: 'Tenant no encontrado' });
      return finderCategoriesFor(ctx.services.db, tenant.id);
    }),
});
