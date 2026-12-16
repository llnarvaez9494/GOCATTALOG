import { eq, schema } from '@gocattalog/db';
import {
  attachComFabricInputSchema,
  cartLineIdInputSchema,
  configuredUnitPrice,
  setServiceTierInputSchema,
  updateCartQuantityInputSchema,
} from '@gocattalog/domain';
import { TRPCError } from '@trpc/server';

import {
  CART_ERRORS,
  cartCount,
  loadPricedCart,
  lockLineDraft,
  lockOwnedDraft,
  recomputeDraftTotals,
  resolveInstallationPricing,
} from '../cart';
import { comFabricKey } from '../configurator';
import { CART_RATE_LIMITS } from '../rate-limit';
import { designerProcedure, enforceRateLimits, router } from '../trpc';
import { PUBLISHED_PRODUCT_STATUS } from './catalog';

const { quotes, quoteItems, designers, products, productVariants, productCom } = schema;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Carrito de cotización (Prompt 21): los borradores del diseñador, uno por fabricante. Editar
 * cantidades, quitar ítems, pedir instalación y completar la tela COM. El envío y la compra
 * están en `quotes.submitFormal` / `quotes.purchase` (revalidan todo con precios vivos).
 */
export const cartRouter = router({
  get: designerProcedure.query(async ({ ctx }) => {
    const paymentsAvailable = (ctx.services.payments ?? null) !== null;
    const [sections, [designer]] = await Promise.all([
      loadPricedCart(ctx.services.db, {
        user: ctx.user,
        designerId: ctx.designer.id,
        paymentsAvailable,
        // El checker del carrito comprueba que la foto de la tela exista, como el checkout. Si el
        // almacenamiento falla, el carrito se sigue viendo (la tela cuenta como presente) y el
        // checkout, que no perdona errores, decide al enviar.
        fabricExists: (key) => ctx.services.spacePhotos.exists(key).catch(() => true),
      }),
      ctx.services.db
        .select({ fullName: designers.fullName, company: designers.company })
        .from(designers)
        .where(eq(designers.id, ctx.designer.id))
        .limit(1),
    ]);
    return {
      // Un borrador sin ítems no se puede borrar (historial): simplemente no se muestra.
      sections: sections.map((s) => s.view).filter((s) => s.lines.length > 0),
      contactDefaults: {
        name: designer?.fullName ?? '',
        email: ctx.user.email,
        company: designer?.company ?? '',
      },
      paymentsAvailable,
    };
  }),

  count: designerProcedure.query(({ ctx }) => cartCount(ctx.services.db, ctx.designer.id)),

  updateQuantity: designerProcedure
    .input(updateCartQuantityInputSchema)
    .mutation(async ({ ctx, input }) => {
      await enforceRateLimits(ctx, [[CART_RATE_LIMITS.writePerUser, ctx.user.id]]);
      return ctx.services.db.transaction(async (tx) => {
        const { quote } = await lockLineDraft(tx, {
          lineId: input.lineId,
          designerId: ctx.designer.id,
        });
        await tx
          .update(quoteItems)
          .set({ quantity: input.quantity })
          .where(eq(quoteItems.id, input.lineId));
        await recomputeDraftTotals(tx, quote.id, ctx.services.now());
        return { lineId: input.lineId, quantity: input.quantity };
      });
    }),

  removeLine: designerProcedure.input(cartLineIdInputSchema).mutation(async ({ ctx, input }) => {
    await enforceRateLimits(ctx, [[CART_RATE_LIMITS.writePerUser, ctx.user.id]]);
    return ctx.services.db.transaction(async (tx) => {
      const { quote } = await lockLineDraft(tx, {
        lineId: input.lineId,
        designerId: ctx.designer.id,
      });
      // El trigger de 0018 solo permite borrar ítems de cotizaciones en borrador.
      await tx.delete(quoteItems).where(eq(quoteItems.id, input.lineId));
      const { itemCount } = await recomputeDraftTotals(tx, quote.id, ctx.services.now());
      return { removed: input.lineId, itemCount };
    });
  }),

  /**
   * Servicio logístico de la sección (Prompt 22): drop-off, full service o white glove. Un tier
   * sin tarifa del fabricante ("Consultar con el dealer") no se puede elegir.
   */
  setServiceTier: designerProcedure
    .input(setServiceTierInputSchema)
    .mutation(async ({ ctx, input }) => {
      await enforceRateLimits(ctx, [[CART_RATE_LIMITS.writePerUser, ctx.user.id]]);
      return ctx.services.db.transaction(async (tx) => {
        const quote = await lockOwnedDraft(tx, {
          quoteId: input.quoteId,
          designerId: ctx.designer.id,
        });
        const pricing = await resolveInstallationPricing(tx, {
          tenantId: quote.tenantId,
          dealerId: null,
        });
        if (pricing[input.serviceTier] === null) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: CART_ERRORS.SERVICE_TIER_UNAVAILABLE,
          });
        }
        // Primero el costo a 0 (el check exige costo 0 en drop-off); luego se recalcula.
        await tx
          .update(quotes)
          .set({ serviceTier: input.serviceTier, installationCostCents: 0 })
          .where(eq(quotes.id, quote.id));
        const { totals } = await recomputeDraftTotals(tx, quote.id, ctx.services.now());
        return {
          quoteId: quote.id,
          serviceTier: input.serviceTier,
          installationCostCents: totals.installationCents,
        };
      });
    }),

  /**
   * Completa la tela COM de una línea desde el carrito (la foto se sube antes con
   * `productSheet.uploadComFabric`). Vuelve a preciar la línea con el recargo COM.
   */
  attachComFabric: designerProcedure
    .input(attachComFabricInputSchema)
    .mutation(async ({ ctx, input }) => {
      await enforceRateLimits(ctx, [[CART_RATE_LIMITS.writePerUser, ctx.user.id]]);
      const designerId = ctx.designer.id;
      const key = comFabricKey(designerId, input.fabricId);
      if (!(await ctx.services.spacePhotos.exists(key))) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'COM_FABRIC_NOT_FOUND' });
      }
      return ctx.services.db.transaction(async (tx) => {
        const { quote, line } = await lockLineDraft(tx, { lineId: input.lineId, designerId });
        const [product] = await tx
          .select({
            basePrice: products.basePrice,
            status: products.status,
            deletedAt: products.deletedAt,
          })
          .from(products)
          .where(eq(products.id, line.productId));
        const [com] = await tx
          .select({
            accepts: productCom.accepts,
            upcharge: productCom.upcharge,
            extraLeadTimeDays: productCom.extraLeadTimeDays,
          })
          .from(productCom)
          .where(eq(productCom.productId, line.productId))
          .limit(1);
        if (
          !product ||
          product.status !== PUBLISHED_PRODUCT_STATUS ||
          product.deletedAt !== null ||
          com?.accepts !== true
        ) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'COM_NOT_ACCEPTED' });
        }
        const [variant] = line.variantId
          ? await tx
              .select({ priceDelta: productVariants.priceDelta })
              .from(productVariants)
              .where(eq(productVariants.id, line.variantId))
          : [];
        const price = configuredUnitPrice({
          basePrice: product.basePrice,
          priceDelta: variant?.priceDelta ?? null,
          com: true,
          comUpcharge: com.upcharge,
        });
        const base = isRecord(line.configurationJson)
          ? line.configurationJson
          : { version: 1, variantId: line.variantId };
        await tx
          .update(quoteItems)
          .set({
            unitPrice: price.unit,
            configurationJson: {
              ...base,
              com: {
                fabricKey: key,
                upcharge: price.comUpcharge,
                upchargePending: price.comUpchargePending,
                extraLeadTimeDays: com.extraLeadTimeDays,
              },
              price,
            },
          })
          .where(eq(quoteItems.id, line.id));
        await recomputeDraftTotals(tx, quote.id, ctx.services.now());
        // Sin precio en la respuesta: el carrito lo relee (bandado si no hay vínculo aprobado).
        return { lineId: line.id };
      });
    }),
});
