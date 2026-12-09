import { and, eq, isNull, schema } from '@gocattalog/db';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { canViewTradePrices, resolveTenantAccess } from '../policy';
import { protectedProcedure, router } from '../trpc';

const { products } = schema;

export const catalogRouter = router({
  /**
   * Precio trade de un producto, aplicando la política en el servidor:
   *  - admin, o miembro del tenant dueño          → precio exacto
   *  - diseñador con vínculo APROBADO a ese tenant → precio exacto
   *  - diseñador sin vínculo aprobado              → producto visible, precio oculto
   *  - fabricante/dealer de OTRO tenant            → NOT_FOUND (no revela que existe)
   */
  productPrice: protectedProcedure
    .input(z.object({ productId: z.uuid() }))
    .query(async ({ ctx, input }) => {
      const [product] = await ctx.services.db
        .select({
          id: products.id,
          tenantId: products.tenantId,
          sku: products.sku,
          name: products.name,
          basePrice: products.basePrice,
          currency: products.currency,
        })
        .from(products)
        .where(and(eq(products.id, input.productId), isNull(products.deletedAt)))
        .limit(1);
      if (!product) throw new TRPCError({ code: 'NOT_FOUND', message: 'Producto no encontrado' });

      const access = await resolveTenantAccess(ctx.services.db, ctx.user, product.tenantId);
      const base = { productId: product.id, sku: product.sku, name: product.name };

      if (canViewTradePrices(access)) {
        return {
          ...base,
          visibility: 'exact' as const,
          basePrice: product.basePrice,
          currency: product.currency,
        };
      }
      if (ctx.user.role === 'designer') return { ...base, visibility: 'hidden' as const };
      throw new TRPCError({ code: 'NOT_FOUND', message: 'Producto no encontrado' });
    }),
});
