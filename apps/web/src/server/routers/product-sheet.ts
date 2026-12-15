import { and, eq, isNull, ne, schema, sql } from '@gocattalog/db';
import {
  addToQuoteInputSchema,
  ASSET_TYPES,
  comFabricUploadInputSchema,
  configuratorGetInputSchema,
  certificationBadgeOf,
  fromPrice,
  MAX_CART_LINES,
  MAX_QUOTE_QUANTITY,
  minConfiguredPrice,
  parseDimensions,
  requestSheetFieldInputSchema,
  sheetProductIdInputSchema,
  type AssetTypeCode,
  type CertificationBadge,
  type ProductDimensions,
  type SheetField,
  variantLabel,
} from '@gocattalog/domain';
import { TRPCError } from '@trpc/server';

import { AUDIT_ACTIONS, recordAudit } from '../audit';
import { CART_ERRORS, recomputeDraftTotals } from '../cart';
import {
  comFabricKey,
  ConfigurationError,
  configuratorView,
  loadConfigSource,
  normalizeFabricImage,
  resolveConfiguration,
} from '../configurator';
import {
  canSubmitFormalQuote,
  canViewTradePrices,
  isActiveDesignerStatus,
  resolveTenantAccess,
  type Actor,
  type TenantAccess,
} from '../policy';
import { PRODUCT_SHEET_RATE_LIMITS } from '../rate-limit';
import { VIEW_URL_TTL_SECONDS } from '../space-photos-storage';
import {
  designerProcedure,
  enforceRateLimits,
  protectedProcedure,
  router,
  type Context,
} from '../trpc';
import { PUBLISHED_PRODUCT_STATUS } from './catalog';

const { products, productVariants, productSpecs, productCertifications, productAssets } = schema;

const notFound = () => new TRPCError({ code: 'NOT_FOUND', message: 'Producto no encontrado' });

/** Errores del configurador → BAD_REQUEST con código estable (la UI los explica). */
function configGuard<T>(promise: Promise<T>): Promise<T> {
  return promise.catch((error: unknown) => {
    if (error instanceof ConfigurationError) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: error.code });
    }
    throw error;
  });
}

/** Grupos del acordeón de descargas (orden de la pestaña) y lo que se espera en cada uno. */
const DOWNLOAD_GROUPS = ['technical', 'commercial', 'sustainability', 'manuals'] as const;
type DownloadGroup = (typeof DOWNLOAD_GROUPS)[number];
/** Si no hay fila, estos se muestran igual como "pendiente / solicitar". */
const EXPECTED_DOWNLOADS: AssetTypeCode[] = [
  'dwg',
  'revit',
  'price_list',
  'tear_sheet',
  'epd',
  'manual',
];
const REQUESTABLE_ASSETS: Partial<Record<AssetTypeCode, SheetField>> = {
  dwg: 'dwg',
  revit: 'revit',
  price_list: 'price_list',
  tear_sheet: 'tear_sheet',
  epd: 'epd',
  manual: 'manual',
};

async function publishedProduct(ctx: Context, productId: string) {
  const [product] = await ctx.services.db
    .select({ product: products, manufacturer: schema.tenants.name })
    .from(products)
    .innerJoin(schema.tenants, eq(schema.tenants.id, products.tenantId))
    .where(
      and(
        eq(products.id, productId),
        eq(products.status, PUBLISHED_PRODUCT_STATUS),
        isNull(products.deletedAt),
      ),
    )
    .limit(1);
  if (!product) throw notFound();
  return product;
}

/**
 * Quién ve la ficha (misma política que catalog.priceView):
 *  - acceso total o vínculo aprobado → precio "desde" exacto
 *  - diseñador activo sin vínculo     → precio "desde" en banda (fromPrice)
 *  - cualquier otro                   → NOT_FOUND (no se revela que existe)
 */
async function sheetAccess(
  ctx: Context,
  user: Actor,
  tenantId: string,
): Promise<TenantAccess | 'browse'> {
  const access = await resolveTenantAccess(ctx.services.db, user, tenantId);
  if (canViewTradePrices(access)) return access;
  if (user.role !== 'designer') throw notFound();
  const designer = await ctx.services.db.query.designers.findFirst({
    where: (d, { eq: equals }) => equals(d.userId, user.id),
    columns: { status: true },
  });
  if (!designer || !isActiveDesignerStatus(designer.status)) throw notFound();
  return 'browse';
}

async function availableVariants(ctx: Context, productId: string) {
  return ctx.services.db
    .select({ priceDelta: productVariants.priceDelta, available: productVariants.available })
    .from(productVariants)
    .where(eq(productVariants.productId, productId));
}

const recordStr = (v: unknown): Record<string, string> | null => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (typeof val === 'string' || typeof val === 'number') out[k] = String(val);
  }
  return Object.keys(out).length > 0 ? out : null;
};

export interface SheetDownload {
  type: AssetTypeCode;
  group: DownloadGroup;
  url: string | null;
  fileName: string | null;
  effectiveDate: string | null;
  /** Campo a solicitar si falta (solo los tipos esperados). */
  requestField: SheetField | null;
}

/**
 * Ficha de producto del diseñador (Prompt 13). Todo lo calculable se calcula aquí (precio
 * "desde", pendientes, badges); la UI solo dibuja.
 */
export const productSheetRouter = router({
  get: protectedProcedure.input(sheetProductIdInputSchema).query(async ({ ctx, input }) => {
    const { product: p, manufacturer } = await publishedProduct(ctx, input.productId);
    const access = await sheetAccess(ctx, ctx.user, p.tenantId);
    const db = ctx.services.db;

    const [variants, [specs], certs, assets, [com]] = await Promise.all([
      availableVariants(ctx, p.id),
      db.select().from(productSpecs).where(eq(productSpecs.productId, p.id)).limit(1),
      db.select().from(productCertifications).where(eq(productCertifications.productId, p.id)),
      db.select().from(productAssets).where(eq(productAssets.productId, p.id)),
      db.select().from(schema.productCom).where(eq(schema.productCom.productId, p.id)).limit(1),
    ]);

    // Precio "desde": mínimo configurable exacto; banda hacia abajo si no hay vínculo aprobado.
    const exactFrom = minConfiguredPrice(p.basePrice, variants);
    const exact = access !== 'browse';

    const asset = (type: AssetTypeCode) => {
      const row = assets.find((a) => a.type === type);
      return row?.status === 'available' && row.fileUrl ? row : null;
    };

    const certifications = certs
      .map((c) => ({
        standard: c.standard,
        badge: certificationBadgeOf(c.standard),
        status: c.status,
        documentUrl: c.status === 'certified' ? c.documentUrl : null,
      }))
      .filter((c): c is typeof c & { badge: CertificationBadge } => c.badge !== null);

    const dimensions: ProductDimensions | null = parseDimensions(
      specs?.dimensionsJson,
      specs?.adjustableHeightRange,
    );

    const downloads: SheetDownload[] = [];
    for (const type of Object.keys(ASSET_TYPES) as AssetTypeCode[]) {
      const group = ASSET_TYPES[type].group;
      if (!(DOWNLOAD_GROUPS as readonly string[]).includes(group)) continue;
      const row = assets.find((a) => a.type === type);
      const ready = asset(type);
      if (!row && !EXPECTED_DOWNLOADS.includes(type)) continue;
      downloads.push({
        type,
        group: group as DownloadGroup,
        url: ready?.fileUrl ?? null,
        fileName: ready?.fileName ?? null,
        effectiveDate: ready?.effectiveDate ?? null,
        requestField: ready ? null : (REQUESTABLE_ASSETS[type] ?? null),
      });
    }

    const keyFeatures = Array.isArray(p.keyFeatures)
      ? p.keyFeatures.filter((f): f is string => typeof f === 'string' && f.trim() !== '')
      : null;
    const quickship = specs?.quickship ?? null;

    const sheet = {
      id: p.id,
      sku: p.sku,
      name: p.name,
      manufacturer,
      designerName: p.designerName,
      officeCategory: p.officeCategory,
      description: p.description,
      keyFeatures: keyFeatures && keyFeatures.length > 0 ? keyFeatures : null,
      price: {
        visibility: exact ? ('exact' as const) : ('from' as const),
        from: exact ? exactFrom : fromPrice(exactFrom),
        currency: p.currency,
        validUntil: p.priceValidUntil,
        /** A partir de esta cantidad, precio enterprise (se cotiza aparte). */
        enterpriseThreshold: p.enterpriseThreshold,
      },
      leadTime: {
        minWeeks: p.leadTimeWeeks,
        maxWeeks: p.leadTimeMaxWeeks,
        updatedAt: (p.availabilityUpdatedAt ?? p.updatedAt).toISOString(),
      },
      availability: {
        status: p.availability,
        quickship,
        quickshipDays: quickship ? (specs?.quickshipLeadTimeDays ?? null) : null,
      },
      certifications,
      baaTaa: specs?.baaTaaCompliant ?? null,
      directPurchaseEnabled: p.directPurchaseEnabled,
      canSubmitFormalQuote: canSubmitFormalQuote(access === 'browse' ? 'none' : access),
      media: {
        main: p.mainImageUrl ?? asset('white_bg_photo')?.fileUrl ?? null,
        ambient: asset('hi_res_images')?.fileUrl ?? null,
        video: asset('video')?.fileUrl ?? null,
        model3d: asset('3d_model')?.fileUrl ?? null,
      },
      specs: {
        dimensions,
        materials: recordStr(specs?.materialsJson),
        weightCapacityLbs: specs?.weightCapacityLbs ?? null,
        warrantyYears: specs?.warrantyYears ?? null,
        countryOfOrigin: specs?.countryOfOrigin ?? null,
        moq: specs?.moq ?? null,
        careNotes: specs?.careNotes ?? null,
        terms: specs?.terms ?? null,
        com: com
          ? {
              accepts: com.accepts,
              minYards: com.minYards,
              extraLeadTimeDays: com.extraLeadTimeDays,
            }
          : null,
      },
      tearSheetUrl: asset('tear_sheet')?.fileUrl ?? null,
      downloads,
    };

    const missing: SheetField[] = [];
    const add = (field: SheetField, isMissing: boolean) => {
      if (isMissing) missing.push(field);
    };
    add('designer_name', !sheet.designerName);
    add('description', !sheet.description);
    add('key_features', !sheet.keyFeatures);
    add('price_valid_until', !sheet.price.validUntil);
    add('lead_time', sheet.leadTime.minWeeks === null);
    add('main_image', !sheet.media.main);
    add('ambient_photo', !sheet.media.ambient);
    add('video', !sheet.media.video);
    add('model_3d', !sheet.media.model3d);
    add('dimensions', !dimensions);
    add('materials', !sheet.specs.materials);
    add('weight_capacity', sheet.specs.weightCapacityLbs === null);
    add('warranty', sheet.specs.warrantyYears === null);
    add('country_of_origin', !sheet.specs.countryOfOrigin);
    add('moq', sheet.specs.moq === null);
    add('com', !com);
    add('care_notes', !sheet.specs.careNotes);
    add('quickship', quickship === null);
    add('baa_taa', sheet.baaTaa === null);
    add('tear_sheet', !sheet.tearSheetUrl);

    return { ...sheet, pending: missing, requested: await requestedFields(ctx, ctx.user.id, p.id) };
  }),

  /**
   * "Solicitar al fabricante": registra la demanda de un campo pendiente en audit_log (una vez
   * por diseñador, producto y campo: pedirlo dos veces no suma demanda).
   */
  requestField: designerProcedure
    .input(requestSheetFieldInputSchema)
    .mutation(async ({ ctx, input }) => {
      const { product } = await publishedProduct(ctx, input.productId);
      await sheetAccess(ctx, ctx.user, product.tenantId);
      const already = await requestedFields(ctx, ctx.user.id, product.id);
      if (already.includes(input.field)) return { field: input.field, alreadyRequested: true };
      await enforceRateLimits(ctx, [[PRODUCT_SHEET_RATE_LIMITS.fieldRequestPerUser, ctx.user.id]]);
      await recordAudit(ctx.services.db, {
        action: AUDIT_ACTIONS.CATALOG_FIELD_REQUESTED,
        actorId: ctx.user.id,
        tenantId: product.tenantId,
        targetType: 'product',
        targetId: product.id,
        metadata: { field: input.field, sku: product.sku, designerId: ctx.designer.id },
      });
      return { field: input.field, alreadyRequested: false };
    }),

  /**
   * Configurador (Prompt 17): selectores según la categoría, cada configuración válida (variante
   * disponible) con su precio, imagen y quick-ship ya calculados, más COM y plazo. La UI cambia
   * precio e imagen al instante eligiendo entre estos valores, sin volver a consultar.
   */
  configuration: protectedProcedure
    .input(configuratorGetInputSchema)
    .query(async ({ ctx, input }) => {
      const { product } = await publishedProduct(ctx, input.productId);
      const access = await sheetAccess(ctx, ctx.user, product.tenantId);
      const src = await loadConfigSource(ctx.services.db, product);
      return configuratorView(product, src, {
        exact: access !== 'browse',
        ...(input.variantId ? { preferVariantId: input.variantId } : {}),
      });
    }),

  /**
   * COM: el diseñador sube la foto de su tela. Se guarda (JPEG reducido) en su carpeta privada
   * del bucket de fotos; el id se envía luego con "Añadir a cotización".
   */
  uploadComFabric: designerProcedure
    .input(comFabricUploadInputSchema)
    .mutation(async ({ ctx, input }) => {
      const { product } = await publishedProduct(ctx, input.productId);
      await sheetAccess(ctx, ctx.user, product.tenantId);
      const [com] = await ctx.services.db
        .select({ accepts: schema.productCom.accepts })
        .from(schema.productCom)
        .where(eq(schema.productCom.productId, product.id))
        .limit(1);
      if (com?.accepts !== true) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'COM_NOT_ACCEPTED' });
      }
      await enforceRateLimits(ctx, [[PRODUCT_SHEET_RATE_LIMITS.comUploadPerUser, ctx.user.id]]);
      const bytes = await configGuard(normalizeFabricImage(input.image.base64));
      const fabricId = crypto.randomUUID();
      const key = comFabricKey(ctx.designer.id, fabricId);
      await ctx.services.spacePhotos.put(key, bytes, 'image/jpeg');
      return {
        fabricId,
        viewUrl: await ctx.services.spacePhotos.createReadUrl(key, VIEW_URL_TTL_SECONDS),
      };
    }),

  /**
   * "Añadir a cotización": suma la CONFIGURACIÓN EXACTA a la cotización borrador del diseñador
   * con ese fabricante (la crea si no existe). El servidor resuelve la selección a una variante
   * disponible (o rechaza la combinación), valida COM y calcula el precio unitario; guarda
   * `variant_id` y la configuración completa en `quote_items.configuration_json`. Enviarla
   * formalmente sigue exigiendo vínculo aprobado (quotes.submitFormal).
   */
  addToQuote: designerProcedure.input(addToQuoteInputSchema).mutation(async ({ ctx, input }) => {
    const { product } = await publishedProduct(ctx, input.productId);
    const access = await sheetAccess(ctx, ctx.user, product.tenantId);
    await enforceRateLimits(ctx, [[PRODUCT_SHEET_RATE_LIMITS.addToQuotePerUser, ctx.user.id]]);
    const designerId = ctx.designer.id;
    const src = await loadConfigSource(ctx.services.db, product);
    const config = await configGuard(
      resolveConfiguration({
        product,
        src,
        configuration: input.configuration,
        designerId,
        fabricExists: (key) => ctx.services.spacePhotos.exists(key),
      }),
    );
    const { unitPrice, variantId, fabricKey, configurationJson } = config;
    return ctx.services.db.transaction(async (tx) => {
      const { quotes, quoteItems } = schema;
      const findDraft = () =>
        tx
          .select({ id: quotes.id })
          .from(quotes)
          .where(
            and(
              eq(quotes.designerId, designerId),
              eq(quotes.tenantId, product.tenantId),
              eq(quotes.status, 'draft'),
            ),
          )
          .limit(1)
          .for('update');
      let [quote] = await findDraft();
      if (!quote) {
        // Un solo carrito por diseñador y fabricante (índice único parcial, 0018): si otra
        // petición lo creó a la vez, se usa el suyo.
        [quote] = await tx
          .insert(quotes)
          .values({ designerId, tenantId: product.tenantId, currency: product.currency })
          .onConflictDoNothing()
          .returning({ id: quotes.id });
        if (!quote) [quote] = await findDraft();
      }
      if (!quote) throw new Error('No se pudo crear la cotización');
      // Misma línea = mismo producto, misma variante y misma tela COM (o ninguna).
      const [existing] = await tx
        .select({ id: quoteItems.id, quantity: quoteItems.quantity })
        .from(quoteItems)
        .where(
          and(
            eq(quoteItems.quoteId, quote.id),
            eq(quoteItems.productId, product.id),
            variantId ? eq(quoteItems.variantId, variantId) : isNull(quoteItems.variantId),
            sql`coalesce(${quoteItems.configurationJson}->'com'->>'fabricKey', '') = ${fabricKey ?? ''}`,
          ),
        )
        .limit(1);
      // "Elegir variante": la línea a reemplazar debe seguir en ESTE borrador y ser del MISMO
      // producto. Si ya no está (otra pestaña la reemplazó), se avisa en vez de sumar a ciegas.
      let replaceTarget: { id: string } | undefined;
      if (input.replaceLineId !== undefined) {
        [replaceTarget] = await tx
          .select({ id: quoteItems.id })
          .from(quoteItems)
          .where(
            and(
              eq(quoteItems.id, input.replaceLineId),
              eq(quoteItems.quoteId, quote.id),
              eq(quoteItems.productId, product.id),
            ),
          )
          .limit(1)
          .for('update');
        if (!replaceTarget) {
          throw new TRPCError({ code: 'CONFLICT', message: CART_ERRORS.LINE_NOT_FOUND });
        }
      }
      // Reemplazar la MISMA línea (misma configuración) fija su cantidad; si no, se suma.
      const quantity =
        existing && existing.id === replaceTarget?.id
          ? input.quantity
          : (existing?.quantity ?? 0) + input.quantity;
      // Sumar a una línea existente no puede pasar del máximo por línea (ni desbordar totales).
      if (quantity > MAX_QUOTE_QUANTITY) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: CART_ERRORS.QUANTITY_TOO_LARGE });
      }
      const replaceLineId =
        replaceTarget && replaceTarget.id !== existing?.id ? replaceTarget.id : null;
      // Snapshots: el ítem se sigue leyendo igual aunque el producto cambie o se borre.
      const productName = product.name;
      const variantName = variantLabel(configurationJson.options);
      let lineId: string;
      if (existing) {
        await tx
          .update(quoteItems)
          .set({ quantity, unitPrice, configurationJson, productName, variantName })
          .where(eq(quoteItems.id, existing.id));
        lineId = existing.id;
      } else {
        // La línea que se reemplaza no cuenta para el máximo (se borra justo después).
        const [lines] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(quoteItems)
          .where(
            and(
              eq(quoteItems.quoteId, quote.id),
              replaceLineId ? ne(quoteItems.id, replaceLineId) : undefined,
            ),
          );
        if ((lines?.n ?? 0) >= MAX_CART_LINES) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: CART_ERRORS.CART_FULL });
        }
        const [line] = await tx
          .insert(quoteItems)
          .values({
            tenantId: product.tenantId,
            quoteId: quote.id,
            productId: product.id,
            variantId,
            productName,
            variantName,
            quantity,
            unitPrice,
            configurationJson,
          })
          .returning({ id: quoteItems.id });
        if (!line) throw new Error('No se pudo guardar el ítem');
        lineId = line.id;
      }
      // "Elegir variante" desde el carrito: la línea vieja (mismo producto, mismo borrador del
      // diseñador) se borra; el borrador sigue en draft, así que el trigger lo permite.
      if (replaceLineId) {
        await tx
          .delete(quoteItems)
          .where(
            and(
              eq(quoteItems.id, replaceLineId),
              eq(quoteItems.quoteId, quote.id),
              eq(quoteItems.productId, product.id),
            ),
          );
      }
      // Total del borrador = ítems + instalación (si se pidió en el carrito).
      const { itemCount } = await recomputeDraftTotals(tx, quote.id, ctx.services.now());
      return {
        quoteId: quote.id,
        lineId,
        itemCount,
        productQuantity: quantity,
        variantId,
        // Sin vínculo aprobado: el mismo precio "desde" que muestra la ficha, nunca el exacto.
        unitPrice: access === 'browse' ? fromPrice(unitPrice) : unitPrice,
      };
    });
  }),
});

/** Campos de ESTE producto que el usuario actual ya solicitó. */
async function requestedFields(
  ctx: Context,
  userId: string,
  productId: string,
): Promise<SheetField[]> {
  const { auditLog } = schema;
  const rows = await ctx.services.db
    .select({ field: sql<string>`${auditLog.metadataJson}->>'field'` })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.action, AUDIT_ACTIONS.CATALOG_FIELD_REQUESTED),
        eq(auditLog.actorId, userId),
        eq(auditLog.targetId, productId),
      ),
    );
  return [...new Set(rows.map((r) => r.field as SheetField))];
}
