import { and, eq, isNull, schema, type AppDatabase } from '@gocattalog/db';
import type { ProductForm } from '@gocattalog/domain';
import { TRPCError } from '@trpc/server';

import { isForeignAssetUrl } from '../assets';
import type { Services } from '../trpc';

const { products, tenantCategories } = schema;

/**
 * Reglas de escritura del catálogo compartidas por el CRUD (Prompt 07) y la aprobación de la
 * bandeja de importación (Prompt 08).
 */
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

export const err = (code: TRPCError['code'], message: string) => new TRPCError({ code, message });
export const notFound = () => err('NOT_FOUND', CATALOG_ERRORS.NOT_FOUND);

export type Db = Pick<
  AppDatabase,
  'select' | 'selectDistinct' | 'insert' | 'update' | 'delete' | 'execute'
>;

export async function assertCategoryAllowed(db: Db, tenantId: string, code: string) {
  const [row] = await db
    .select({ code: tenantCategories.categoryCode })
    .from(tenantCategories)
    .where(and(eq(tenantCategories.tenantId, tenantId), eq(tenantCategories.categoryCode, code)))
    .limit(1);
  if (!row) throw err('BAD_REQUEST', CATALOG_ERRORS.CATEGORY_NOT_ALLOWED);
}

export async function assertSkuFree(db: Db, tenantId: string, sku: string, exceptId?: string) {
  const [row] = await db
    .select({ id: products.id })
    .from(products)
    .where(and(eq(products.tenantId, tenantId), eq(products.sku, sku), isNull(products.deletedAt)))
    .limit(1);
  if (row && row.id !== exceptId) throw err('CONFLICT', CATALOG_ERRORS.SKU_EXISTS);
}

/** Toda URL del formulario que apunte a un archivo subido debe ser de ESTE tenant. */
export function assertOwnedUrls(services: Services, tenantId: string, form: ProductForm) {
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
