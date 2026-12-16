import { and, eq, inArray, isNull, schema, sql, type AppDatabase } from '@gocattalog/db';
import {
  type ChangeKind,
  type DiffField,
  type ImportProposal,
  type ProductSnapshot,
} from '@gocattalog/domain';

import { diffProposal, discontinuedDiff, type ItemDiff } from './compare';

/** Cualquier ejecutor de consultas (base o transacción). */
type Db = Pick<AppDatabase, 'select'>;

const products = schema.products;
const certs = schema.productCertifications;

/** Cotizaciones "abiertas": un descontinuado ahí merece aviso. */
const OPEN_QUOTE_STATUSES = ['draft', 'submitted', 'approved', 'ordered', 'sent'] as const;

type ProductRow = Pick<
  typeof products.$inferSelect,
  | 'id'
  | 'sku'
  | 'name'
  | 'officeCategory'
  | 'basePrice'
  | 'currency'
  | 'leadTimeWeeks'
  | 'status'
  | 'updatedAt'
>;

const productColumns = {
  id: products.id,
  sku: products.sku,
  name: products.name,
  officeCategory: products.officeCategory,
  basePrice: products.basePrice,
  currency: products.currency,
  leadTimeWeeks: products.leadTimeWeeks,
  status: products.status,
  updatedAt: products.updatedAt,
};

async function withCertifications(
  db: Db,
  tenantId: string,
  rows: ProductRow[],
): Promise<ProductSnapshot[]> {
  const byProduct = new Map<string, ProductSnapshot['certifications']>();
  for (let i = 0; i < rows.length; i += 500) {
    const ids = rows.slice(i, i + 500).map((r) => r.id);
    if (ids.length === 0) continue;
    const found = await db
      .select({
        productId: certs.productId,
        standard: certs.standard,
        status: certs.status,
        documentUrl: certs.documentUrl,
      })
      .from(certs)
      .where(and(eq(certs.tenantId, tenantId), inArray(certs.productId, ids)));
    for (const c of found) {
      const list = byProduct.get(c.productId) ?? [];
      list.push({ standard: c.standard, status: c.status, documentUrl: c.documentUrl });
      byProduct.set(c.productId, list);
    }
  }
  return rows.map((r) => ({
    id: r.id,
    sku: r.sku,
    name: r.name,
    officeCategory: r.officeCategory,
    basePrice: r.basePrice,
    currency: r.currency as ProductSnapshot['currency'],
    leadTimeWeeks: r.leadTimeWeeks,
    status: r.status,
    updatedAt: r.updatedAt.toISOString(),
    certifications: (byProduct.get(r.id) ?? []).sort((a, b) =>
      a.standard.localeCompare(b.standard),
    ),
  }));
}

/** Productos vigentes (no borrados) por SKU, sin distinguir mayúsculas. Clave: sku en minúsculas. */
export async function loadSnapshotsBySku(
  db: Db,
  tenantId: string,
  skus: readonly string[],
): Promise<Map<string, ProductSnapshot>> {
  const lower = [...new Set(skus.map((s) => s.toLowerCase()))];
  const rows: ProductRow[] = [];
  for (let i = 0; i < lower.length; i += 500) {
    rows.push(
      ...(await db
        .select(productColumns)
        .from(products)
        .where(
          and(
            eq(products.tenantId, tenantId),
            isNull(products.deletedAt),
            inArray(sql`lower(${products.sku})`, lower.slice(i, i + 500)),
          ),
        )),
    );
  }
  const map = new Map<string, ProductSnapshot>();
  for (const s of await withCertifications(db, tenantId, rows)) {
    const key = s.sku.toLowerCase();
    // Si dos SKU solo difieren en mayúsculas, gana la coincidencia exacta.
    if (!map.has(key) || skus.includes(s.sku)) map.set(key, s);
  }
  return map;
}

export async function loadActiveSnapshots(db: Db, tenantId: string): Promise<ProductSnapshot[]> {
  const rows = await db
    .select(productColumns)
    .from(products)
    .where(
      and(
        eq(products.tenantId, tenantId),
        isNull(products.deletedAt),
        eq(products.status, 'active'),
      ),
    );
  return withCertifications(db, tenantId, rows);
}

export async function loadSnapshot(
  db: Db,
  tenantId: string,
  productId: string,
): Promise<ProductSnapshot | null> {
  const rows = await db
    .select(productColumns)
    .from(products)
    .where(
      and(eq(products.tenantId, tenantId), eq(products.id, productId), isNull(products.deletedAt)),
    )
    .limit(1);
  const [snap] = await withCertifications(db, tenantId, rows);
  return snap ?? null;
}

/** Cuántas cotizaciones abiertas incluyen cada producto. */
export async function openQuoteCounts(
  db: Db,
  tenantId: string,
  productIds: readonly string[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (productIds.length === 0) return out;
  const rows = await db
    .select({
      productId: schema.quoteItems.productId,
      n: sql<number>`count(distinct ${schema.quotes.id})::int`,
    })
    .from(schema.quoteItems)
    .innerJoin(schema.quotes, eq(schema.quotes.id, schema.quoteItems.quoteId))
    .where(
      and(
        inArray(schema.quoteItems.productId, [...productIds]),
        inArray(schema.quotes.status, [...OPEN_QUOTE_STATUSES]),
      ),
    )
    .groupBy(schema.quoteItems.productId);
  for (const r of rows) out.set(r.productId, r.n);
  return out;
}

/** ¿El producto está en alguna cotización (de cualquier estado)? */
export async function isQuoted(db: Db, productId: string): Promise<boolean> {
  const rows = await db
    .select({ id: schema.quoteItems.id })
    .from(schema.quoteItems)
    .where(eq(schema.quoteItems.productId, productId))
    .limit(1);
  return rows.length > 0;
}

export interface RecomputedDiff extends ItemDiff {
  productId: string | null;
  baseSnapshot: ProductSnapshot | null;
  baseProductUpdatedAt: Date | null;
}

/**
 * Recalcula la diferencia de un ítem contra el catálogo ACTUAL (tras una edición en línea o
 * cuando el producto cambió desde la importación).
 */
export async function recomputeItemDiff(
  db: Db,
  tenantId: string,
  item: {
    data: ImportProposal;
    presentFields: readonly DiffField[];
    changeKind: ChangeKind;
    productId: string | null;
    /** Foto anterior (respaldo si el producto ya no existe). */
    baseSnapshot: ProductSnapshot | null;
  },
): Promise<RecomputedDiff> {
  if (item.changeKind === 'discontinued' && item.productId) {
    const base = await loadSnapshot(db, tenantId, item.productId);
    if (base?.status !== 'active') {
      // Ya no está activo (lo borraron o descontinuaron): no hay nada que descontinuar.
      const snap = base ?? item.baseSnapshot;
      return {
        kind: 'unchanged',
        changes: [],
        anomalies: [],
        productId: item.productId,
        baseSnapshot: snap,
        baseProductUpdatedAt: snap ? new Date(snap.updatedAt) : null,
      };
    }
    const quotes = await openQuoteCounts(db, tenantId, [base.id]);
    return {
      ...discontinuedDiff(base, { openQuotes: quotes.get(base.id) ?? 0, mass: null }),
      productId: base.id,
      baseSnapshot: base,
      baseProductUpdatedAt: new Date(base.updatedAt),
    };
  }
  const sku = item.data.identification.sku;
  const base = sku
    ? ((await loadSnapshotsBySku(db, tenantId, [sku])).get(sku.toLowerCase()) ?? null)
    : null;
  const diff = diffProposal({ proposal: item.data, present: new Set(item.presentFields), base });
  return {
    ...diff,
    productId: base?.id ?? null,
    baseSnapshot: base,
    baseProductUpdatedAt: base ? new Date(base.updatedAt) : null,
  };
}
