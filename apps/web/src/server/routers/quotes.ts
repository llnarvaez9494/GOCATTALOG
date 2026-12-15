import { and, eq, schema } from '@gocattalog/db';
import {
  directPurchaseInputSchema,
  quoteIdInputSchema,
  submitQuoteInputSchema,
} from '@gocattalog/domain';
import { TRPCError } from '@trpc/server';

import { CHECKOUT_ERRORS, checkoutQuote, quoteReceipt } from '../checkout';
import { CART_RATE_LIMITS } from '../rate-limit';
import { designerProcedure, enforceRateLimits, router, type Context } from '../trpc';

const { quotes } = schema;

export const QUOTE_ERRORS = {
  /** Sin vínculo aprobado con el tenant de la cotización (Prompt 09.5). */
  LINK_REQUIRED: CHECKOUT_ERRORS.LINK_REQUIRED,
  NOT_DRAFT: CHECKOUT_ERRORS.NOT_DRAFT,
  /** Carrito y checkout (Prompt 21). */
  BLOCKED: CHECKOUT_ERRORS.BLOCKED,
  TOTAL_CHANGED: CHECKOUT_ERRORS.TOTAL_CHANGED,
  NOT_DIRECT_PURCHASE: CHECKOUT_ERRORS.NOT_DIRECT_PURCHASE,
  PAYMENT_DECLINED: CHECKOUT_ERRORS.PAYMENT_DECLINED,
  PAYMENTS_UNAVAILABLE: CHECKOUT_ERRORS.PAYMENTS_UNAVAILABLE,
  DEALER_NOT_LINKED: CHECKOUT_ERRORS.DEALER_NOT_LINKED,
} as const;

/** La cotización debe ser del diseñador ANTES de gastar el límite de envíos. */
async function assertOwned(ctx: Context, quoteId: string, designerId: string) {
  const [row] = await ctx.services.db
    .select({ id: quotes.id })
    .from(quotes)
    .where(and(eq(quotes.id, quoteId), eq(quotes.designerId, designerId)))
    .limit(1);
  if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'Cotización no encontrada' });
}

export const quotesRouter = router({
  /**
   * Camino A — "Solicitar Cotización" (draft → submitted). SOLO con vínculo aprobado al
   * fabricante; el servidor vuelve a correr el Pre-submission Checker con precios vivos,
   * compara el total que vio el diseñador y enruta al dealer (vínculo aprobado) o al fabricante.
   */
  submitFormal: designerProcedure.input(submitQuoteInputSchema).mutation(async ({ ctx, input }) => {
    await assertOwned(ctx, input.quoteId, ctx.designer.id);
    await enforceRateLimits(ctx, [[CART_RATE_LIMITS.checkoutPerUser, ctx.user.id]]);
    return checkoutQuote(ctx, input, 'quote');
  }),

  /**
   * Camino B — "Comprar ahora" (draft → ordered): solo si TODOS los productos tienen compra
   * directa (y el resto de reglas de elegibilidad). Pago SIMULADO: no hay tarjeta.
   */
  purchase: designerProcedure.input(directPurchaseInputSchema).mutation(async ({ ctx, input }) => {
    await assertOwned(ctx, input.quoteId, ctx.designer.id);
    await enforceRateLimits(ctx, [
      [CART_RATE_LIMITS.checkoutPerUser, ctx.user.id],
      [CART_RATE_LIMITS.paymentPerUser, ctx.user.id],
    ]);
    return checkoutQuote(ctx, input, 'direct_purchase');
  }),

  /** Pantalla post-checkout: "¡Cotización Enviada!" o "¡Pago Exitoso!" (desde snapshots). */
  receipt: designerProcedure
    .input(quoteIdInputSchema)
    .query(({ ctx, input }) => quoteReceipt(ctx, input.quoteId)),
});
