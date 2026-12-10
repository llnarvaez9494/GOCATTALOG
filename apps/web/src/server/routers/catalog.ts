import { and, eq, isNull, schema } from '@gocattalog/db';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { fromPrice } from '@gocattalog/domain';

import {
  canSubmitFormalQuote,
  canViewTradePrices,
  isActiveDesignerStatus,
  resolveTenantAccess,
} from '../policy';
import { protectedProcedure, router } from '../trpc';

const { products } = schema;

/**
 * Estado publicado del producto. El enum `product_status` es draft | active | discontinued:
 * `active` es el único estado publicado. Borradores y descontinuados no se exponen aquí.
 */
export const PUBLISHED_PRODUCT_STATUS = 'active';

const notFound = () => new TRPCError({ code: 'NOT_FOUND', message: 'Producto no encontrado' });

export const catalogRouter = router({
  /**
   * Precio trade de un producto PUBLICADO, aplicando la política en el servidor:
   *  - admin, o miembro del tenant dueño          → precio exacto
   *  - diseñador con vínculo APROBADO a ese tenant → precio exacto
   *  - cualquier otro (diseñador sin vínculo aprobado, miembro de otro tenant)
   *                                                → NOT_FOUND, sin nombre ni SKU
   *  - borrador, descontinuado o borrado           → NOT_FOUND para todos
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
        .where(
          and(
            eq(products.id, input.productId),
            eq(products.status, PUBLISHED_PRODUCT_STATUS),
            isNull(products.deletedAt),
          ),
        )
        .limit(1);
      if (!product) throw notFound();

      // Sin acceso al tenant dueño: misma respuesta que si el producto no existiera.
      const access = await resolveTenantAccess(ctx.services.db, ctx.user, product.tenantId);
      if (!canViewTradePrices(access)) throw notFound();

      return {
        productId: product.id,
        sku: product.sku,
        name: product.name,
        visibility: 'exact' as const,
        basePrice: product.basePrice,
        currency: product.currency,
      };
    }),

  /**
   * Precio que ve el usuario actual (Prompt 09.5):
   *  - con acceso total o vínculo APROBADO → exacto, y el diseñador puede enviar cotización
   *  - diseñador activo SIN vínculo aprobado → solo "desde" (banda hacia abajo, ver fromPrice),
   *    sin poder enviar cotización formal
   *  - cualquier otro (miembro de otro tenant, diseñador suspendido) → NOT_FOUND
   */
  priceView: protectedProcedure
    .input(z.object({ productId: z.uuid() }))
    .query(async ({ ctx, input }) => {
      const [product] = await ctx.services.db
        .select({
          id: products.id,
          tenantId: products.tenantId,
          basePrice: products.basePrice,
          currency: products.currency,
        })
        .from(products)
        .where(
          and(
            eq(products.id, input.productId),
            eq(products.status, PUBLISHED_PRODUCT_STATUS),
            isNull(products.deletedAt),
          ),
        )
        .limit(1);
      if (!product) throw notFound();
      const access = await resolveTenantAccess(ctx.services.db, ctx.user, product.tenantId);
      if (canViewTradePrices(access)) {
        return {
          productId: product.id,
          visibility: 'exact' as const,
          price: product.basePrice,
          currency: product.currency,
          canSubmitFormalQuote: canSubmitFormalQuote(access),
        };
      }
      if (ctx.user.role !== 'designer') throw notFound();
      const designer = await ctx.services.db.query.designers.findFirst({
        where: (d, { eq: equals }) => equals(d.userId, ctx.user.id),
        columns: { status: true },
      });
      if (!designer || !isActiveDesignerStatus(designer.status)) throw notFound();
      return {
        productId: product.id,
        visibility: 'from' as const,
        price: fromPrice(product.basePrice),
        currency: product.currency,
        canSubmitFormalQuote: false,
      };
    }),
});
