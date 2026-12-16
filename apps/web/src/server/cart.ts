import { and, asc, eq, inArray, ne, schema, sql, type AppDatabase } from '@gocattalog/db';
import {
  canSubmitQuote,
  cartLineIssues,
  cartQuoteIssues,
  centsToMoney,
  comOf,
  configuredUnitPrice,
  directPurchaseEligibility,
  enterpriseProductIds,
  fromPrice,
  INSTALLATION_PRICING_DEFAULT,
  isOwnFabricKey,
  lineTotalCents,
  moneyToCents,
  quoteTotals,
  type CartLineIssue,
  type CartQuoteIssue,
  type DirectPurchaseBlock,
  type InstallationPricing,
  type LineCom,
} from '@gocattalog/domain';
import { TRPCError } from '@trpc/server';

import type { AppUser } from './auth/users';
import { tenantKindSql } from './designer-links/service';
import { canSubmitFormalQuote, resolveTenantAccess } from './policy';
import { PUBLISHED_PRODUCT_STATUS } from './routers/catalog';

/**
 * Carrito de cotización (Prompt 21), lado servidor. El carrito son las cotizaciones en BORRADOR
 * del diseñador: una por fabricante (índice único parcial), cada una una "sección". Precios,
 * checker, umbral enterprise, instalación y compra directa se calculan aquí con datos VIVOS y
 * las reglas de @gocattalog/domain; la UI solo muestra el resultado.
 */

export type Tx = Parameters<Parameters<AppDatabase['transaction']>[0]>[0];
type Db = AppDatabase | Tx;

const { quotes, quoteItems, products, productVariants, productCom, tenants, designerLinks } =
  schema;

export const CART_ERRORS = {
  LINE_NOT_FOUND: 'CART_LINE_NOT_FOUND',
  QUOTE_NOT_FOUND: 'Cotización no encontrada',
  NOT_DRAFT: 'QUOTE_NOT_DRAFT',
  CART_FULL: 'CART_FULL',
  DEALER_NOT_LINKED: 'QUOTE_DEALER_NOT_LINKED',
  TOTAL_TOO_LARGE: 'QUOTE_TOTAL_TOO_LARGE',
  QUANTITY_TOO_LARGE: 'QUOTE_QUANTITY_TOO_LARGE',
} as const;

/**
 * Tarifa de instalación de una cotización. Hoy siempre el placeholder ($150 por proyecto o $15
 * por unidad, el mayor). Aquí se enchufará la configuración por dealer/fabricante.
 */
export function resolveInstallationPricing(_scope: {
  tenantId: string;
  dealerId: string | null;
}): InstallationPricing {
  return INSTALLATION_PRICING_DEFAULT;
}

// ── Enrutamiento: dealer (vínculo aprobado) o fabricante ──────────────────────────────────────

export interface QuoteRecipient {
  kind: 'dealer' | 'manufacturer';
  dealerId: string | null;
  recipientTenantId: string;
  recipientName: string;
  /** Dealers con vínculo aprobado del diseñador (más antiguo primero). */
  options: { id: string; name: string }[];
}

/**
 * ¿A quién va la cotización/orden? Si el diseñador tiene un dealer con vínculo APROBADO, a ese
 * dealer (`dealer_id`): el pedido explícitamente o, si no, el aprobado hace más tiempo (estable:
 * aprobar otro dealer no reenruta en silencio). Sin dealer, al fabricante (`tenant_id`).
 */
export async function resolveQuoteRecipient(
  db: Db,
  input: {
    designerId: string;
    quoteTenantId: string;
    quoteTenantName: string;
    requestedDealerId?: string | undefined;
  },
): Promise<QuoteRecipient> {
  const options = await db
    .select({ id: designerLinks.tenantId, name: tenants.name })
    .from(designerLinks)
    .innerJoin(tenants, eq(tenants.id, designerLinks.tenantId))
    .where(
      and(
        eq(designerLinks.designerId, input.designerId),
        eq(designerLinks.status, 'approved'),
        ne(designerLinks.tenantId, input.quoteTenantId),
        sql`${tenantKindSql} = 'dealer'`,
      ),
    )
    .orderBy(
      sql`${designerLinks.approvedAt} asc nulls last`,
      asc(designerLinks.createdAt),
      asc(designerLinks.tenantId),
    );
  let chosen = options[0];
  if (input.requestedDealerId !== undefined) {
    chosen = options.find((o) => o.id === input.requestedDealerId);
    if (!chosen) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: CART_ERRORS.DEALER_NOT_LINKED });
    }
  }
  if (!chosen) {
    return {
      kind: 'manufacturer',
      dealerId: null,
      recipientTenantId: input.quoteTenantId,
      recipientName: input.quoteTenantName,
      options,
    };
  }
  return {
    kind: 'dealer',
    dealerId: chosen.id,
    recipientTenantId: chosen.id,
    recipientName: chosen.name,
    options,
  };
}

// ── Lectura del carrito ───────────────────────────────────────────────────────────────────────

export interface CartLineView {
  id: string;
  productId: string;
  productName: string;
  variantId: string | null;
  variantName: string | null;
  sku: string | null;
  imageUrl: string | null;
  quantity: number;
  unitPrice: string;
  lineTotal: string;
  enterprise: boolean;
  enterpriseThreshold: number;
  directPurchaseEnabled: boolean;
  com: { selected: true; fabricPending: boolean; upchargePending: boolean } | null;
  issues: CartLineIssue[];
}

export interface CartSection {
  quoteId: string;
  tenant: { id: string; name: string };
  currency: string;
  /** exact = vínculo aprobado (precio trade); from = valores en banda hacia abajo. */
  priceVisibility: 'exact' | 'from';
  lines: CartLineView[];
  quoteIssues: CartQuoteIssue[];
  canSubmit: boolean;
  requiresInstallation: boolean;
  installationCost: string;
  installationPricing: { flat: string; perUnit: string };
  units: number;
  subtotal: string;
  total: string;
  enterprise: boolean;
  directPurchase: { eligible: boolean; reasons: DirectPurchaseBlock[] };
  routing: {
    kind: 'dealer' | 'manufacturer';
    recipientName: string;
    dealerOptions: { id: string; name: string }[];
    defaultDealerId: string | null;
  };
}

/** Datos internos de una línea (precio vivo exacto) que el checkout persiste. */
export interface PricedLine {
  id: string;
  productId: string;
  productName: string;
  variantName: string | null;
  quantity: number;
  unitCents: number;
  configurationJson: unknown;
  com: LineCom;
  comUpchargePending: boolean;
  priceBreakdown: ReturnType<typeof configuredUnitPrice>;
}

export interface PricedSection {
  view: CartSection;
  lines: PricedLine[];
  totals: ReturnType<typeof quoteTotals>;
  pricing: InstallationPricing;
  enterpriseIds: Set<string>;
  recipient: QuoteRecipient;
  /** Claves de tela COM a verificar en el almacenamiento antes de enviar. */
}

interface CartQuoteRow {
  id: string;
  tenantId: string;
  tenantName: string;
  currency: string;
  dealerId: string | null;
  requiresInstallation: boolean;
}

/**
 * Carga y precia las secciones del carrito (cotizaciones en borrador del diseñador). Con
 * `quoteIds` solo esas (el checkout las relee DENTRO de su transacción, ya bloqueadas).
 */
export async function loadPricedCart(
  db: Db,
  input: {
    user: AppUser;
    designerId: string;
    paymentsAvailable: boolean;
    quoteIds?: readonly string[];
    requestedDealerId?: string | undefined;
    /**
     * ¿Existe la foto de la tela COM en el almacenamiento? Si se pasa, una tela con clave válida
     * pero sin archivo cuenta como faltante (COM_FABRIC_MISSING), igual que en el checkout.
     */
    fabricExists?: (key: string) => Promise<boolean>;
  },
): Promise<PricedSection[]> {
  const conditions = [eq(quotes.designerId, input.designerId), eq(quotes.status, 'draft')];
  if (input.quoteIds) conditions.push(inArray(quotes.id, [...input.quoteIds]));
  const quoteRows: CartQuoteRow[] = await db
    .select({
      id: quotes.id,
      tenantId: quotes.tenantId,
      tenantName: tenants.name,
      currency: quotes.currency,
      dealerId: quotes.dealerId,
      requiresInstallation: quotes.requiresInstallation,
    })
    .from(quotes)
    .innerJoin(tenants, eq(tenants.id, quotes.tenantId))
    .where(and(...conditions))
    .orderBy(asc(tenants.name), asc(quotes.createdAt));
  if (quoteRows.length === 0) return [];

  const lineRows = await db
    .select()
    .from(quoteItems)
    .where(
      inArray(
        quoteItems.quoteId,
        quoteRows.map((q) => q.id),
      ),
    )
    .orderBy(asc(quoteItems.createdAt), asc(quoteItems.id));
  const productIds = [...new Set(lineRows.map((l) => l.productId))];
  const variantIds = [
    ...new Set(lineRows.map((l) => l.variantId).filter((v): v is string => v !== null)),
  ];
  const [productRows, variantRows, availableCounts, comRows] = await Promise.all([
    productIds.length
      ? db
          .select({
            id: products.id,
            name: products.name,
            sku: products.sku,
            status: products.status,
            deletedAt: products.deletedAt,
            basePrice: products.basePrice,
            currency: products.currency,
            directPurchaseEnabled: products.directPurchaseEnabled,
            enterpriseThreshold: products.enterpriseThreshold,
            mainImageUrl: products.mainImageUrl,
          })
          .from(products)
          .where(inArray(products.id, productIds))
      : [],
    variantIds.length
      ? db
          .select({
            id: productVariants.id,
            priceDelta: productVariants.priceDelta,
            available: productVariants.available,
            imageUrl: productVariants.imageUrl,
          })
          .from(productVariants)
          .where(inArray(productVariants.id, variantIds))
      : [],
    productIds.length
      ? db
          .select({ productId: productVariants.productId, n: sql<number>`count(*)::int` })
          .from(productVariants)
          .where(
            and(
              inArray(productVariants.productId, productIds),
              eq(productVariants.available, true),
            ),
          )
          .groupBy(productVariants.productId)
      : [],
    productIds.length
      ? db
          .select({
            productId: productCom.productId,
            accepts: productCom.accepts,
            upcharge: productCom.upcharge,
          })
          .from(productCom)
          .where(inArray(productCom.productId, productIds))
      : [],
  ]);
  // Telas COM: una consulta por clave distinta, en paralelo (HEAD, sin descargar la foto).
  const fabricCandidates = [
    ...new Set(
      lineRows
        .map((l) => comOf(l.configurationJson).fabricKey)
        .filter((k): k is string => k !== null && isOwnFabricKey(input.designerId, k)),
    ),
  ];
  const { fabricExists } = input;
  const fabricPresent = new Map(
    fabricExists
      ? await Promise.all(fabricCandidates.map(async (k) => [k, await fabricExists(k)] as const))
      : fabricCandidates.map((k) => [k, true] as const),
  );
  const productById = new Map(productRows.map((p) => [p.id, p]));
  const variantById = new Map(variantRows.map((v) => [v.id, v]));
  const availableByProduct = new Map(availableCounts.map((r) => [r.productId, r.n]));
  const comByProduct = new Map(comRows.map((c) => [c.productId, c]));

  const sections: PricedSection[] = [];
  for (const quote of quoteRows) {
    const linked = canSubmitFormalQuote(await resolveTenantAccess(db, input.user, quote.tenantId));
    // Sin vínculo aprobado se banda SOLO el precio unitario y todo lo demás se deriva de él
    // (q × unidad bandada, subtotal = suma, total = subtotal + instalación). Bandar cada producto
    // por separado dejaría despejar el precio exacto cambiando la cantidad, y los números no sumarían.
    const shownUnitCents = (exactUnit: string) =>
      moneyToCents(linked ? exactUnit : fromPrice(exactUnit));
    const shownLines: { quantity: number; unitCents: number }[] = [];
    const priced: PricedLine[] = [];
    const views: CartLineView[] = [];
    const rows = lineRows.filter((l) => l.quoteId === quote.id);
    for (const line of rows) {
      const product = productById.get(line.productId);
      const variant = line.variantId ? variantById.get(line.variantId) : undefined;
      const comRow = comByProduct.get(line.productId);
      const com = comOf(line.configurationJson);
      const fabricKeyValid =
        com.fabricKey !== null &&
        isOwnFabricKey(input.designerId, com.fabricKey) &&
        fabricPresent.get(com.fabricKey) === true;
      const price = configuredUnitPrice({
        basePrice: product?.basePrice ?? line.unitPrice,
        priceDelta: variant?.priceDelta ?? null,
        com: com.selected && com.fabricKey !== null,
        comUpcharge: comRow?.upcharge ?? null,
      });
      const issues = cartLineIssues({
        productActive:
          product !== undefined &&
          product.status === PUBLISHED_PRODUCT_STATUS &&
          product.deletedAt === null,
        productHasAvailableVariants: (availableByProduct.get(line.productId) ?? 0) > 0,
        variantId: line.variantId,
        variantAvailable: line.variantId === null ? null : (variant?.available ?? false),
        com,
        comAccepted: comRow?.accepts === true,
        fabricKeyValid,
        lineCurrency: product?.currency ?? quote.currency,
        quoteCurrency: quote.currency,
      });
      const unitCents = moneyToCents(price.unit);
      const comUpchargePending = com.selected && (comRow?.upcharge ?? null) === null;
      shownLines.push({ quantity: line.quantity, unitCents: shownUnitCents(price.unit) });
      priced.push({
        id: line.id,
        productId: line.productId,
        productName: product?.name ?? line.productName,
        variantName: line.variantName,
        quantity: line.quantity,
        unitCents,
        configurationJson: line.configurationJson,
        com,
        comUpchargePending,
        priceBreakdown: price,
      });
      views.push({
        id: line.id,
        productId: line.productId,
        productName: product?.name ?? line.productName,
        variantId: line.variantId,
        variantName: line.variantName,
        sku: product?.sku ?? null,
        imageUrl: variant?.imageUrl ?? product?.mainImageUrl ?? null,
        quantity: line.quantity,
        unitPrice: centsToMoney(shownUnitCents(price.unit)),
        lineTotal: centsToMoney(lineTotalCents(line.quantity, shownUnitCents(price.unit))),
        enterprise: false,
        enterpriseThreshold: product?.enterpriseThreshold ?? Number.MAX_SAFE_INTEGER,
        directPurchaseEnabled: product?.directPurchaseEnabled ?? false,
        com: com.selected
          ? { selected: true, fabricPending: !fabricKeyValid, upchargePending: comUpchargePending }
          : null,
        issues,
      });
    }

    const enterpriseIds = enterpriseProductIds(
      views.map((v) => ({
        productId: v.productId,
        quantity: v.quantity,
        enterpriseThreshold: v.enterpriseThreshold,
      })),
    );
    for (const v of views) v.enterprise = enterpriseIds.has(v.productId);
    const pricing = resolveInstallationPricing({
      tenantId: quote.tenantId,
      dealerId: quote.dealerId,
    });
    const totals = quoteTotals({
      lines: priced.map((p) => ({ quantity: p.quantity, unitCents: p.unitCents })),
      requiresInstallation: quote.requiresInstallation,
      pricing,
    });
    // Lo que ve el diseñador (bandado si no hay vínculo; idéntico a `totals` si lo hay).
    const shown = quoteTotals({
      lines: shownLines,
      requiresInstallation: quote.requiresInstallation,
      pricing,
    });
    const quoteIssues = cartQuoteIssues({
      lineCount: rows.length,
      linked,
      tooLarge: totals.tooLarge,
    });
    const canSubmit = canSubmitQuote(
      views.map((v) => v.issues),
      quoteIssues,
    );
    const directPurchase = directPurchaseEligibility({
      lines: priced.map((p) => ({
        directPurchaseEnabled: productById.get(p.productId)?.directPurchaseEnabled ?? false,
        comUpchargePending: p.comUpchargePending,
      })),
      enterprise: enterpriseIds.size > 0,
      blocking: !canSubmit,
      paymentsAvailable: input.paymentsAvailable,
    });
    const recipient = await resolveQuoteRecipient(db, {
      designerId: input.designerId,
      quoteTenantId: quote.tenantId,
      quoteTenantName: quote.tenantName,
      requestedDealerId: input.requestedDealerId,
    });
    sections.push({
      view: {
        quoteId: quote.id,
        tenant: { id: quote.tenantId, name: quote.tenantName },
        currency: quote.currency,
        priceVisibility: linked ? 'exact' : 'from',
        lines: views,
        quoteIssues,
        canSubmit,
        requiresInstallation: quote.requiresInstallation,
        installationCost: centsToMoney(totals.installationCents),
        installationPricing: {
          flat: centsToMoney(pricing.flatPerProjectCents),
          perUnit: centsToMoney(pricing.perUnitCents),
        },
        units: totals.units,
        subtotal: centsToMoney(shown.subtotalCents),
        total: centsToMoney(shown.totalCents),
        enterprise: enterpriseIds.size > 0,
        directPurchase,
        routing: {
          kind: recipient.kind,
          recipientName: recipient.recipientName,
          dealerOptions: recipient.options,
          defaultDealerId: recipient.dealerId,
        },
      },
      lines: priced,
      totals,
      pricing,
      enterpriseIds,
      recipient,
    });
  }
  return sections;
}

// ── Escrituras del borrador ───────────────────────────────────────────────────────────────────

/**
 * Recalcula el total "último conocido" del borrador (precios guardados + instalación). El
 * checkout vuelve a calcularlo con precios vivos.
 */
export async function recomputeDraftTotals(tx: Tx, quoteId: string, now: Date) {
  const [quote] = await tx
    .select({
      tenantId: quotes.tenantId,
      dealerId: quotes.dealerId,
      requiresInstallation: quotes.requiresInstallation,
    })
    .from(quotes)
    .where(eq(quotes.id, quoteId));
  if (!quote) throw new Error('Cotización inexistente');
  const lines = await tx
    .select({ quantity: quoteItems.quantity, unitPrice: quoteItems.unitPrice })
    .from(quoteItems)
    .where(eq(quoteItems.quoteId, quoteId));
  const totals = quoteTotals({
    lines: lines.map((l) => ({ quantity: l.quantity, unitCents: moneyToCents(l.unitPrice) })),
    requiresInstallation: quote.requiresInstallation,
    pricing: resolveInstallationPricing(quote),
  });
  // No cabe en numeric(12,2): se rechaza el cambio entero (rollback).
  if (totals.tooLarge) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: CART_ERRORS.TOTAL_TOO_LARGE });
  }
  await tx
    .update(quotes)
    .set({
      total: centsToMoney(totals.totalCents),
      installationCostCents: totals.installationCents,
      updatedAt: now,
    })
    .where(eq(quotes.id, quoteId));
  return { itemCount: lines.length, totals };
}

export interface LockedQuote {
  id: string;
  tenantId: string;
  status: string;
  currency: string;
  payloadJson: unknown;
}

/** Bloquea (FOR UPDATE) una cotización del diseñador. Ajena → NOT_FOUND. */
export async function lockOwnedQuote(
  tx: Tx,
  input: { quoteId: string; designerId: string },
): Promise<LockedQuote> {
  const [quote] = await tx
    .select({
      id: quotes.id,
      tenantId: quotes.tenantId,
      status: quotes.status,
      currency: quotes.currency,
      payloadJson: quotes.payloadJson,
    })
    .from(quotes)
    .where(and(eq(quotes.id, input.quoteId), eq(quotes.designerId, input.designerId)))
    .for('update');
  if (!quote) throw new TRPCError({ code: 'NOT_FOUND', message: CART_ERRORS.QUOTE_NOT_FOUND });
  return quote;
}

/** Igual, pero exige borrador (el carrito solo edita borradores). */
export async function lockOwnedDraft(tx: Tx, input: { quoteId: string; designerId: string }) {
  const quote = await lockOwnedQuote(tx, input);
  if (quote.status !== 'draft') {
    throw new TRPCError({ code: 'CONFLICT', message: CART_ERRORS.NOT_DRAFT });
  }
  return quote;
}

/**
 * Bloquea el borrador de una línea y relee la línea bajo el bloqueo. Orden de bloqueo: siempre
 * cotización → ítems (igual que addToQuote y el checkout).
 */
export async function lockLineDraft(tx: Tx, input: { lineId: string; designerId: string }) {
  const [found] = await tx
    .select({ quoteId: quoteItems.quoteId })
    .from(quoteItems)
    .innerJoin(quotes, eq(quotes.id, quoteItems.quoteId))
    .where(and(eq(quoteItems.id, input.lineId), eq(quotes.designerId, input.designerId)))
    .limit(1);
  if (!found) throw new TRPCError({ code: 'NOT_FOUND', message: CART_ERRORS.LINE_NOT_FOUND });
  const quote = await lockOwnedDraft(tx, { quoteId: found.quoteId, designerId: input.designerId });
  const [line] = await tx.select().from(quoteItems).where(eq(quoteItems.id, input.lineId));
  if (!line) throw new TRPCError({ code: 'NOT_FOUND', message: CART_ERRORS.LINE_NOT_FOUND });
  return { quote, line };
}

/** Badge del header: líneas y unidades en todos los borradores del diseñador. */
export async function cartCount(db: Db, designerId: string) {
  const [row] = await db
    .select({
      lines: sql<number>`count(${quoteItems.id})::int`,
      units: sql<number>`coalesce(sum(${quoteItems.quantity}), 0)::int`,
    })
    .from(quoteItems)
    .innerJoin(quotes, eq(quotes.id, quoteItems.quoteId))
    .where(and(eq(quotes.designerId, designerId), eq(quotes.status, 'draft')));
  return { lines: row?.lines ?? 0, units: row?.units ?? 0 };
}
