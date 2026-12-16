import { and, asc, eq, schema } from '@gocattalog/db';
import {
  centsToMoney,
  comOf,
  isOwnFabricKey,
  moneyToCents,
  type DirectPurchaseInput,
  type SubmitQuoteInput,
} from '@gocattalog/domain';
import { TRPCError } from '@trpc/server';

import { AUDIT_ACTIONS, recordAudit } from './audit';
import type { AppUser } from './auth/users';
import { CART_ERRORS, loadPricedCart, lockOwnedQuote } from './cart';
import { flushEmails } from './notify';
import { canSubmitFormalQuote, resolveTenantAccess } from './policy';
import { queueQuoteSubmittedMessages } from './quote-email';
import type { Services } from './trpc';

/**
 * Checkout del carrito (Prompt 21). Dos caminos sobre la MISMA cotización en borrador:
 * - Camino A (cotización B2B): draft → submitted.
 * - Camino B (compra directa B2C): draft → ordered, con pago SIMULADO aprobado.
 * Ambos, en una transacción: bloquean la cotización, exigen vínculo aprobado con el fabricante,
 * vuelven a correr el Pre-submission Checker y los precios VIVOS (el cliente no decide nada),
 * comparan el total que vio el diseñador, enrutan al dealer o al fabricante y dejan audit_log.
 */

export const CHECKOUT_ERRORS = {
  LINK_REQUIRED: 'QUOTE_LINK_REQUIRED',
  NOT_DRAFT: CART_ERRORS.NOT_DRAFT,
  BLOCKED: 'QUOTE_BLOCKED',
  TOTAL_CHANGED: 'QUOTE_TOTAL_CHANGED',
  NOT_DIRECT_PURCHASE: 'QUOTE_NOT_DIRECT_PURCHASE',
  PAYMENT_DECLINED: 'PAYMENT_DECLINED',
  PAYMENTS_UNAVAILABLE: 'PAYMENTS_UNAVAILABLE',
  DEALER_NOT_LINKED: CART_ERRORS.DEALER_NOT_LINKED,
} as const;

export interface CheckoutCtx {
  services: Services;
  user: AppUser;
  designer: { id: string };
}

export type CheckoutMode = 'quote' | 'direct_purchase';

/** Pago rechazado: se propaga fuera de la transacción para dejar el audit (sin rollback). */
class PaymentDeclined extends Error {
  constructor(
    readonly quoteId: string,
    readonly tenantId: string,
    readonly amountCents: number,
  ) {
    super(CHECKOUT_ERRORS.PAYMENT_DECLINED);
    this.name = 'PaymentDeclined';
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Existencia de las telas COM del borrador del diseñador, por clave (sin transacción). */
async function prefetchFabricExistence(
  ctx: CheckoutCtx,
  quoteId: string,
): Promise<Map<string, boolean>> {
  const { quotes, quoteItems } = schema;
  const rows = await ctx.services.db
    .select({ configurationJson: quoteItems.configurationJson })
    .from(quoteItems)
    .innerJoin(quotes, eq(quotes.id, quoteItems.quoteId))
    .where(and(eq(quotes.id, quoteId), eq(quotes.designerId, ctx.designer.id)));
  const keys = [
    ...new Set(
      rows
        .map((r) => comOf(r.configurationJson).fabricKey)
        .filter((k): k is string => k !== null && isOwnFabricKey(ctx.designer.id, k)),
    ),
  ];
  return new Map(
    await Promise.all(
      keys.map(async (k) => [k, await ctx.services.spacePhotos.exists(k)] as const),
    ),
  );
}

export async function checkoutQuote(
  ctx: CheckoutCtx,
  input: SubmitQuoteInput | DirectPurchaseInput,
  mode: CheckoutMode,
) {
  const { quotes, quoteItems } = schema;
  // Telas COM: se comprueban ANTES de abrir la transacción (HEAD en paralelo, sin descargar),
  // para no tener la cotización bloqueada durante llamadas de red. Dentro solo se consulta una
  // clave que no estaba aquí (la línea cambió entre medias).
  const fabricChecked = await prefetchFabricExistence(ctx, input.quoteId);
  const fabricExists = async (key: string) =>
    fabricChecked.get(key) ?? (await ctx.services.spacePhotos.exists(key));
  try {
    const result = await ctx.services.db.transaction(async (tx) => {
      const quote = await lockOwnedQuote(tx, {
        quoteId: input.quoteId,
        designerId: ctx.designer.id,
      });
      const access = await resolveTenantAccess(tx, ctx.user, quote.tenantId);
      if (!canSubmitFormalQuote(access)) {
        throw new TRPCError({ code: 'FORBIDDEN', message: CHECKOUT_ERRORS.LINK_REQUIRED });
      }
      if (quote.status !== 'draft') {
        throw new TRPCError({ code: 'CONFLICT', message: CHECKOUT_ERRORS.NOT_DRAFT });
      }
      const payments = ctx.services.payments ?? null;
      const [section] = await loadPricedCart(tx, {
        user: ctx.user,
        designerId: ctx.designer.id,
        paymentsAvailable: payments !== null,
        quoteIds: [quote.id],
        requestedDealerId: input.dealerId,
        fabricExists,
      });
      if (!section) {
        throw new TRPCError({ code: 'NOT_FOUND', message: CART_ERRORS.QUOTE_NOT_FOUND });
      }

      // Pre-submission Checker (servidor), con la existencia de cada foto de tela COM incluida.
      if (!section.view.canSubmit) {
        throw new TRPCError({ code: 'PRECONDITION_FAILED', message: CHECKOUT_ERRORS.BLOCKED });
      }
      const { totals } = section;
      if (totals.totalCents !== moneyToCents(input.expectedTotal)) {
        throw new TRPCError({ code: 'CONFLICT', message: CHECKOUT_ERRORS.TOTAL_CHANGED });
      }

      const now = ctx.services.now();
      let payment: {
        provider: 'simulated';
        reference: string;
        amountCents: number;
        currency: string;
        approvedAt: string;
      } | null = null;
      if (mode === 'direct_purchase') {
        const { eligible, reasons } = section.view.directPurchase;
        if (!payments || (reasons.length === 1 && reasons[0] === 'PAYMENTS_UNAVAILABLE')) {
          throw new TRPCError({
            code: 'PRECONDITION_FAILED',
            message: CHECKOUT_ERRORS.PAYMENTS_UNAVAILABLE,
          });
        }
        if (!eligible) {
          throw new TRPCError({
            code: 'PRECONDITION_FAILED',
            message: CHECKOUT_ERRORS.NOT_DIRECT_PURCHASE,
          });
        }
        // Simulado y síncrono: por eso puede ir dentro de la transacción. Una pasarela real
        // cobra fuera, con clave de idempotencia y una tabla `payments`.
        const token = 'payment' in input ? input.payment.token : 'sim_declined';
        const result = await payments.charge({
          amountCents: totals.totalCents,
          currency: quote.currency,
          token,
          idempotencyKey: quote.id,
        });
        if (result.status === 'declined') {
          throw new PaymentDeclined(quote.id, quote.tenantId, totals.totalCents);
        }
        payment = {
          provider: 'simulated',
          reference: result.reference,
          amountCents: totals.totalCents,
          currency: quote.currency,
          approvedAt: now.toISOString(),
        };
      }

      const recipient = section.recipient;
      // Ítems: precio vivo y snapshot del nombre (el historial ya no depende del producto).
      for (const line of section.lines) {
        const configurationJson = isRecord(line.configurationJson)
          ? { ...line.configurationJson, price: line.priceBreakdown }
          : line.configurationJson;
        await tx
          .update(quoteItems)
          .set({
            unitPrice: centsToMoney(line.unitCents),
            productName: line.productName,
            configurationJson,
          })
          .where(eq(quoteItems.id, line.id));
      }
      const status = mode === 'direct_purchase' ? ('ordered' as const) : ('submitted' as const);
      const enterpriseProductIds = [...section.enterpriseIds];
      const checkout = {
        contact: input.contact,
        submittedAt: now.toISOString(),
        units: totals.units,
        subtotal: centsToMoney(totals.subtotalCents),
        serviceTier: section.view.serviceTier,
        installationCostCents: totals.installationCents,
        servicePricing: section.pricing[section.view.serviceTier],
        total: centsToMoney(totals.totalCents),
        enterpriseProductIds,
        routedTo: recipient.kind,
        recipientTenantId: recipient.recipientTenantId,
        recipientName: recipient.recipientName,
      };
      await tx
        .update(quotes)
        .set({
          status,
          orderType: mode,
          dealerId: recipient.dealerId,
          total: centsToMoney(totals.totalCents),
          installationCostCents: totals.installationCents,
          payloadJson: {
            ...(isRecord(quote.payloadJson) ? quote.payloadJson : {}),
            checkout,
            ...(payment ? { payment } : {}),
          },
          updatedAt: now,
        })
        .where(eq(quotes.id, quote.id));
      // El contacto (datos personales) queda en payload_json, NO en el audit.
      await recordAudit(tx, {
        action:
          mode === 'direct_purchase'
            ? AUDIT_ACTIONS.QUOTE_DIRECT_PURCHASED
            : AUDIT_ACTIONS.QUOTE_FORMAL_SUBMITTED,
        actorId: ctx.user.id,
        tenantId: quote.tenantId,
        targetType: 'quote',
        targetId: quote.id,
        metadata: {
          orderType: mode,
          routedTo: recipient.kind,
          dealerId: recipient.dealerId,
          recipientTenantId: recipient.recipientTenantId,
          itemCount: section.lines.length,
          units: totals.units,
          total: centsToMoney(totals.totalCents),
          installationCostCents: totals.installationCents,
          serviceTier: section.view.serviceTier,
          enterprise: enterpriseProductIds.length > 0,
          ...(payment ? { paymentReference: payment.reference } : {}),
        },
      });
      // Prompt 22: correo al diseñador + aviso al dealer/fabricante, solo con estado submitted
      // (en la misma transacción: outbox). La compra directa no manda este correo.
      if (status === 'submitted') {
        await queueQuoteSubmittedMessages(tx, ctx.services, {
          quoteId: quote.id,
          actorUserId: ctx.user.id,
          designerLocale: ('locale' in input ? input.locale : undefined) ?? 'en',
        });
      }
      return {
        id: quote.id,
        quoteId: quote.id,
        status,
        orderType: mode,
        routedTo: recipient.kind,
        recipient: { tenantId: recipient.recipientTenantId, name: recipient.recipientName },
        dealerId: recipient.dealerId,
        total: centsToMoney(totals.totalCents),
        currency: quote.currency,
        paymentReference: payment?.reference ?? null,
      };
    });
    flushEmails(ctx.services);
    return result;
  } catch (error) {
    if (error instanceof PaymentDeclined) {
      await recordAudit(ctx.services.db, {
        action: AUDIT_ACTIONS.QUOTE_PAYMENT_DECLINED,
        actorId: ctx.user.id,
        tenantId: error.tenantId,
        targetType: 'quote',
        targetId: error.quoteId,
        metadata: { amount: centsToMoney(error.amountCents), provider: 'simulated' },
      });
      throw new TRPCError({ code: 'PAYMENT_REQUIRED', message: CHECKOUT_ERRORS.PAYMENT_DECLINED });
    }
    throw error;
  }
}

/** Resumen post-checkout ("¡Cotización Enviada!" / "¡Pago Exitoso!") SOLO desde snapshots. */
export async function quoteReceipt(ctx: CheckoutCtx, quoteId: string) {
  const { quotes, quoteItems, tenants } = schema;
  const [quote] = await ctx.services.db
    .select({
      id: quotes.id,
      status: quotes.status,
      orderType: quotes.orderType,
      currency: quotes.currency,
      total: quotes.total,
      serviceTier: quotes.serviceTier,
      installationCostCents: quotes.installationCostCents,
      payloadJson: quotes.payloadJson,
      updatedAt: quotes.updatedAt,
      dealerId: quotes.dealerId,
      tenantName: tenants.name,
    })
    .from(quotes)
    .innerJoin(tenants, eq(tenants.id, quotes.tenantId))
    .where(and(eq(quotes.id, quoteId), eq(quotes.designerId, ctx.designer.id)))
    .limit(1);
  // Un borrador cancelado (p. ej. consolidado por 0018) nunca se envió: no hay resumen.
  if (!quote || quote.status === 'cancelled') {
    throw new TRPCError({ code: 'NOT_FOUND', message: CART_ERRORS.QUOTE_NOT_FOUND });
  }
  if (quote.status === 'draft') {
    throw new TRPCError({ code: 'CONFLICT', message: CART_ERRORS.NOT_DRAFT });
  }
  const lines = await ctx.services.db
    .select({
      id: quoteItems.id,
      productName: quoteItems.productName,
      variantName: quoteItems.variantName,
      quantity: quoteItems.quantity,
      unitPrice: quoteItems.unitPrice,
    })
    .from(quoteItems)
    .where(eq(quoteItems.quoteId, quoteId))
    .orderBy(asc(quoteItems.createdAt), asc(quoteItems.id));
  const payload = isRecord(quote.payloadJson) ? quote.payloadJson : {};
  const checkout = isRecord(payload.checkout) ? payload.checkout : {};
  const payment = isRecord(payload.payment) ? payload.payment : null;
  const str = (v: unknown) => (typeof v === 'string' ? v : null);
  // Destinatario: el snapshot del checkout; si falta (cotizaciones previas a 0018), dealer_id
  // manda (nunca se dice "fabricante" cuando la fila tiene un dealer).
  let routedTo: 'dealer' | 'manufacturer' =
    str(checkout.routedTo) === 'dealer' || (checkout.routedTo === undefined && quote.dealerId)
      ? 'dealer'
      : 'manufacturer';
  let recipientName = str(checkout.recipientName);
  if (recipientName === null && quote.dealerId) {
    const [dealer] = await ctx.services.db
      .select({ name: tenants.name })
      .from(tenants)
      .where(eq(tenants.id, quote.dealerId))
      .limit(1);
    recipientName = dealer?.name ?? null;
    routedTo = dealer ? 'dealer' : routedTo;
  }
  return {
    quoteId: quote.id,
    status: quote.status,
    orderType: quote.orderType,
    currency: quote.currency,
    manufacturerName: quote.tenantName,
    routedTo,
    recipientName: recipientName ?? quote.tenantName,
    submittedAt: str(checkout.submittedAt) ?? quote.updatedAt.toISOString(),
    lines: lines.map((l) => ({
      ...l,
      lineTotal: centsToMoney(l.quantity * moneyToCents(l.unitPrice)),
    })),
    subtotal: str(checkout.subtotal) ?? quote.total,
    serviceTier: quote.serviceTier,
    installationCost: centsToMoney(quote.installationCostCents),
    total: quote.total,
    paymentReference: payment ? str(payment.reference) : null,
  };
}
