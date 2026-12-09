import { and, desc, eq, ilike, isNull, or, schema, sql, type AppDatabase } from '@gocattalog/db';
import {
  ASSET_TYPE_CODES,
  createProductInputSchema,
  MAX_VARIANTS,
  productIdInputSchema,
  productListInputSchema,
  updateProductInputSchema,
  type ProductForm,
  type TriState,
} from '@gocattalog/domain';
import { TRPCError } from '@trpc/server';

import { isForeignAssetUrl } from '../assets';
import { AUDIT_ACTIONS, recordAudit } from '../audit';
import {
  insertAggregate,
  loadAggregate,
  updateAggregate,
  VariantInUseError,
  VariantNotFoundError,
} from '../catalog/product-aggregate';
import { isForeignKeyViolation, isUniqueViolation, pgErrorCode } from '../errors';
import { manufacturerProcedure, router, type Services } from '../trpc';

const {
  products,
  productSpecs,
  productCom,
  productAssets,
  tenants,
  tenantCategories,
  officeCategories,
  certificationStandards,
  assetTypes,
} = schema;

/** Códigos de error de negocio (van en `message`). */
export const CATALOG_ERRORS = {
  NOT_FOUND: 'PRODUCT_NOT_FOUND',
  CATEGORY_NOT_ALLOWED: 'CATEGORY_NOT_ALLOWED',
  SKU_EXISTS: 'SKU_EXISTS',
  VARIANT_LIMIT: 'VARIANT_LIMIT',
  VARIANT_NOT_FOUND: 'VARIANT_NOT_FOUND',
  VARIANT_IN_USE: 'VARIANT_IN_USE',
  STALE_PRODUCT: 'STALE_PRODUCT',
  PRODUCT_ARCHIVED: 'PRODUCT_ARCHIVED',
  FOREIGN_ASSET_URL: 'FOREIGN_ASSET_URL',
} as const;

const err = (code: TRPCError['code'], message: string) => new TRPCError({ code, message });
const notFound = () => err('NOT_FOUND', CATALOG_ERRORS.NOT_FOUND);

type Db = Pick<
  AppDatabase,
  'select' | 'selectDistinct' | 'insert' | 'update' | 'delete' | 'execute'
>;

async function assertCategoryAllowed(db: Db, tenantId: string, code: string) {
  const [row] = await db
    .select({ code: tenantCategories.categoryCode })
    .from(tenantCategories)
    .where(and(eq(tenantCategories.tenantId, tenantId), eq(tenantCategories.categoryCode, code)))
    .limit(1);
  if (!row) throw err('BAD_REQUEST', CATALOG_ERRORS.CATEGORY_NOT_ALLOWED);
}

async function assertSkuFree(db: Db, tenantId: string, sku: string, exceptId?: string) {
  const [row] = await db
    .select({ id: products.id })
    .from(products)
    .where(and(eq(products.tenantId, tenantId), eq(products.sku, sku), isNull(products.deletedAt)))
    .limit(1);
  if (row && row.id !== exceptId) throw err('CONFLICT', CATALOG_ERRORS.SKU_EXISTS);
}

/** Toda URL del formulario que apunte a un archivo subido debe ser de ESTE tenant. */
function assertOwnedUrls(services: Services, tenantId: string, form: ProductForm) {
  const urls = [
    form.visual.mainImageUrl,
    ...form.visual.variants.map((v) => v.imageUrl),
    ...form.compliance.certifications.map((c) => c.documentUrl),
    ...form.assets.map((a) => a.url),
  ].filter((u): u is string => u !== null);
  if (urls.some((u) => isForeignAssetUrl(services.assets, u, tenantId))) {
    throw err('BAD_REQUEST', CATALOG_ERRORS.FOREIGN_ASSET_URL);
  }
}

function translateWriteError(error: unknown): never {
  if (error instanceof TRPCError) throw error;
  if (error instanceof VariantNotFoundError) {
    throw err('BAD_REQUEST', CATALOG_ERRORS.VARIANT_NOT_FOUND);
  }
  // Respaldo por si una cotización entra entre la verificación y el borrado (FK RESTRICT
  // = 23001; NO ACTION = 23503).
  if (
    error instanceof VariantInUseError ||
    isForeignKeyViolation(error) ||
    pgErrorCode(error) === '23001'
  ) {
    throw err('CONFLICT', CATALOG_ERRORS.VARIANT_IN_USE);
  }
  if (isUniqueViolation(error)) throw err('CONFLICT', CATALOG_ERRORS.SKU_EXISTS);
  throw error;
}

const TAB_KEYS = [
  'identification',
  'commercial',
  'visual',
  'technical',
  'compliance',
  'logistics',
  'specifications',
  'assets',
] as const;

const triStateWhere = (
  column: typeof productSpecs.quickship | typeof productSpecs.baaTaaCompliant,
  value: TriState | undefined,
) =>
  value === undefined
    ? undefined
    : value === 'pending'
      ? isNull(column)
      : eq(column, value === 'yes');

export const catalogAdminRouter = router({
  /** Opciones del formulario: categorías del tenant, estándares, tipos de asset, defaults. */
  options: manufacturerProcedure.query(async ({ ctx }) => {
    const { db } = ctx.services;
    const [tenant] = await db
      .select({ currency: tenants.currency, enterpriseThreshold: tenants.enterpriseThreshold })
      .from(tenants)
      .where(eq(tenants.id, ctx.tenantId))
      .limit(1);
    const [categories, standards, types] = await Promise.all([
      db
        .select({ code: officeCategories.code, label: officeCategories.label })
        .from(tenantCategories)
        .innerJoin(officeCategories, eq(officeCategories.code, tenantCategories.categoryCode))
        .where(eq(tenantCategories.tenantId, ctx.tenantId))
        .orderBy(officeCategories.sortOrder, officeCategories.code),
      db
        .select({ code: certificationStandards.code, label: certificationStandards.label })
        .from(certificationStandards)
        .orderBy(certificationStandards.code),
      db
        .select({ code: assetTypes.code, group: assetTypes.groupCode, label: assetTypes.label })
        .from(assetTypes)
        .orderBy(assetTypes.sortOrder),
    ]);
    return {
      // Solo las categorías elegidas en el onboarding (sin respaldo a "todas").
      categories,
      certificationStandards: standards,
      assetTypes: types,
      defaults: {
        currency: (tenant?.currency ?? 'USD') as ProductForm['commercial']['currency'],
        enterpriseThreshold: tenant?.enterpriseThreshold ?? 10,
      },
    };
  }),

  /** Lista del DataTable con búsqueda y filtros (categoría, tipo, estado, quickship, BAA/TAA). */
  list: manufacturerProcedure.input(productListInputSchema).query(async ({ ctx, input }) => {
    const pattern = input.query ? `%${input.query.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const availableAssets = sql<number>`(select count(*)::int from ${productAssets} a
      where a.tenant_id = ${products.tenantId} and a.product_id = ${products.id}
        and a.status = 'available')`;
    const rows = await ctx.services.db
      .select({
        id: products.id,
        sku: products.sku,
        name: products.name,
        officeCategory: products.officeCategory,
        type: products.type,
        collectionCode: products.collectionCode,
        status: products.status,
        availability: products.availability,
        basePrice: products.basePrice,
        currency: products.currency,
        mainImageUrl: products.mainImageUrl,
        quickship: productSpecs.quickship,
        baaTaaCompliant: productSpecs.baaTaaCompliant,
        updatedAt: products.updatedAt,
        pendingFieldCount: sql<number>`(cardinality(${products.pendingFields})
          + coalesce(cardinality(${productSpecs.pendingFields}), 0)
          + coalesce(cardinality(${productCom.pendingFields}), 0))::int`,
        availableAssets,
      })
      .from(products)
      .leftJoin(productSpecs, eq(productSpecs.productId, products.id))
      .leftJoin(productCom, eq(productCom.productId, products.id))
      .where(
        and(
          eq(products.tenantId, ctx.tenantId),
          isNull(products.deletedAt),
          pattern
            ? or(
                ilike(products.sku, pattern),
                ilike(products.name, pattern),
                ilike(products.collectionCode, pattern),
                ilike(products.type, pattern),
              )
            : undefined,
          input.officeCategory ? eq(products.officeCategory, input.officeCategory) : undefined,
          input.type ? eq(products.type, input.type) : undefined,
          input.status ? eq(products.status, input.status) : undefined,
          triStateWhere(productSpecs.quickship, input.quickship),
          triStateWhere(productSpecs.baaTaaCompliant, input.baaTaa),
        ),
      )
      .orderBy(desc(products.updatedAt), products.sku)
      .limit(input.limit + 1);
    return {
      truncated: rows.length > input.limit,
      rows: rows.slice(0, input.limit).map(({ pendingFieldCount, availableAssets: av, ...r }) => ({
        ...r,
        basePrice: Number(r.basePrice),
        updatedAt: r.updatedAt.toISOString(),
        pendingFieldCount,
        pendingAssetCount: ASSET_TYPE_CODES.length - av,
      })),
    };
  }),

  /** Un producto como formulario + metadatos (pendientes según la base, variantes en uso). */
  get: manufacturerProcedure.input(productIdInputSchema).query(async ({ ctx, input }) => {
    const aggregate = await loadAggregate(ctx.services.db, ctx.tenantId, input.id);
    if (!aggregate) throw notFound();
    return aggregate;
  }),

  /** Crea el producto con ficha, COM, variantes (≤3), certificaciones y assets. */
  create: manufacturerProcedure.input(createProductInputSchema).mutation(async ({ ctx, input }) => {
    if (input.visual.variants.length > MAX_VARIANTS) {
      throw err('BAD_REQUEST', CATALOG_ERRORS.VARIANT_LIMIT);
    }
    assertOwnedUrls(ctx.services, ctx.tenantId, input);
    const now = ctx.services.now();
    try {
      return await ctx.services.db.transaction(async (tx) => {
        await assertCategoryAllowed(tx, ctx.tenantId, input.identification.officeCategory);
        await assertSkuFree(tx, ctx.tenantId, input.identification.sku);
        const id = await insertAggregate(tx, ctx.tenantId, input, now);
        await recordAudit(tx, {
          action: AUDIT_ACTIONS.CATALOG_PRODUCT_CREATED,
          actorId: ctx.user.id,
          tenantId: ctx.tenantId,
          targetType: 'product',
          targetId: id,
          metadata: {
            sku: input.identification.sku,
            variants: input.visual.variants.length,
            assets: input.assets.length,
            certifications: input.compliance.certifications.length,
          },
        });
        return { id, updatedAt: now.toISOString() };
      });
    } catch (error) {
      translateWriteError(error);
    }
  }),

  /** Guarda el formulario completo (todas las pestañas en una transacción). */
  update: manufacturerProcedure.input(updateProductInputSchema).mutation(async ({ ctx, input }) => {
    const form = input.data;
    if (form.visual.variants.length > MAX_VARIANTS) {
      throw err('BAD_REQUEST', CATALOG_ERRORS.VARIANT_LIMIT);
    }
    assertOwnedUrls(ctx.services, ctx.tenantId, form);
    const now = ctx.services.now();
    try {
      return await ctx.services.db.transaction(async (tx) => {
        // Bloquea la fila: serializa ediciones concurrentes (y el tope de 3 variantes).
        const [locked] = await tx
          .select({ status: products.status, updatedAt: products.updatedAt })
          .from(products)
          .where(
            and(
              eq(products.id, input.id),
              eq(products.tenantId, ctx.tenantId),
              isNull(products.deletedAt),
            ),
          )
          .for('update')
          .limit(1);
        if (!locked) throw notFound();
        if (locked.status === 'discontinued') {
          throw err('CONFLICT', CATALOG_ERRORS.PRODUCT_ARCHIVED);
        }
        if (locked.updatedAt.getTime() !== new Date(input.expectedUpdatedAt).getTime()) {
          throw err('CONFLICT', CATALOG_ERRORS.STALE_PRODUCT);
        }
        const before = await loadAggregate(tx, ctx.tenantId, input.id);
        if (!before) throw notFound();
        // Solo se valida lo que cambia: un producto conserva su categoría aunque el tenant
        // la haya quitado después.
        if (before.form.identification.officeCategory !== form.identification.officeCategory) {
          await assertCategoryAllowed(tx, ctx.tenantId, form.identification.officeCategory);
        }
        if (before.form.identification.sku !== form.identification.sku) {
          await assertSkuFree(tx, ctx.tenantId, form.identification.sku, input.id);
        }
        await updateAggregate(tx, ctx.tenantId, input.id, before.form, form, now);
        const changedTabs = TAB_KEYS.filter(
          (k) => JSON.stringify(before.form[k]) !== JSON.stringify(form[k]),
        );
        await recordAudit(tx, {
          action: AUDIT_ACTIONS.CATALOG_PRODUCT_UPDATED,
          actorId: ctx.user.id,
          tenantId: ctx.tenantId,
          targetType: 'product',
          targetId: input.id,
          metadata: { sku: form.identification.sku, changedTabs },
        });
        return { id: input.id, updatedAt: now.toISOString() };
      });
    } catch (error) {
      translateWriteError(error);
    }
  }),

  /** Soft delete: el producto pasa a `discontinued` (no se borra; las cotizaciones lo citan). */
  archive: manufacturerProcedure
    .input(productIdInputSchema)
    .mutation(({ ctx, input }) =>
      setStatus(ctx, input.id, 'discontinued', AUDIT_ACTIONS.CATALOG_PRODUCT_ARCHIVED),
    ),

  /** Vuelve un producto archivado a borrador. */
  restore: manufacturerProcedure
    .input(productIdInputSchema)
    .mutation(({ ctx, input }) =>
      setStatus(ctx, input.id, 'draft', AUDIT_ACTIONS.CATALOG_PRODUCT_RESTORED),
    ),
});

async function setStatus(
  ctx: { services: Services; tenantId: string; user: { id: string } },
  id: string,
  status: 'discontinued' | 'draft',
  action: (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS],
) {
  const now = ctx.services.now();
  return ctx.services.db.transaction(async (tx) => {
    const [row] = await tx
      .select({ status: products.status, sku: products.sku })
      .from(products)
      .where(
        and(eq(products.id, id), eq(products.tenantId, ctx.tenantId), isNull(products.deletedAt)),
      )
      .for('update')
      .limit(1);
    if (!row) throw notFound();
    // archivar es idempotente; restaurar solo aplica a archivados.
    if (status === 'draft' && row.status !== 'discontinued') {
      return { id, status: row.status, updatedAt: null };
    }
    if (row.status !== status) {
      await tx
        .update(products)
        .set({ status, updatedAt: now })
        .where(and(eq(products.id, id), eq(products.tenantId, ctx.tenantId)));
      await recordAudit(tx, {
        action,
        actorId: ctx.user.id,
        tenantId: ctx.tenantId,
        targetType: 'product',
        targetId: id,
        metadata: { sku: row.sku, from: row.status, to: status },
      });
    }
    return { id, status, updatedAt: now.toISOString() };
  });
}
