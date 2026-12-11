import type { EmbeddingBackend } from '@gocattalog/ai-provider';
import { and, eq, inArray, isNull, schema, sql, type AppDatabase } from '@gocattalog/db';
import {
  CERTIFICATION_FAMILIES,
  certificationBadgeOf,
  effectiveLeadTimeWeeks,
  fromPrice,
  IMAGE_EMBEDDING_DIMENSIONS,
  MATCH_RESULT_LIMIT,
  MATCH_TOP_K,
  rerankMatches,
  type CertificationBadge,
  type MatchAvailability,
  type MatchCertificationFilter,
  type MatchFilters,
} from '@gocattalog/domain';

/**
 * Motor de Finder Match (Prompt 14). La similitud la calcula PostgreSQL con pgvector (distancia
 * coseno `<=>` sobre product_embeddings, índice HNSW); aquí solo se arma la consulta, se agrupa
 * por producto padre y se re-rankea con las señales de negocio (domain: rerankMatches).
 */

type SQL = ReturnType<typeof sql>;

/** Filas de `execute`: postgres-js devuelve un arreglo; PGlite, `{ rows }`. */
function rowsOf<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  const rows = (result as { rows?: unknown } | null)?.rows;
  return Array.isArray(rows) ? (rows as T[]) : [];
}

/** Publicado = mismo criterio que el catálogo y la ficha. */
const PUBLISHED = 'active';
/** Candidatos que examina el índice HNSW antes de filtrar por categoría (pgvector ef_search). */
const HNSW_EF_SEARCH = 400;

/** Vector → literal de pgvector ('[0.1,0.2,…]'). */
export function vectorLiteral(v: readonly number[]): string {
  if (v.length !== IMAGE_EMBEDDING_DIMENSIONS || !v.every((x) => Number.isFinite(x))) {
    throw new Error(
      `Embedding inválido: se esperaban ${String(IMAGE_EMBEDDING_DIMENSIONS)} números`,
    );
  }
  return `[${v.join(',')}]`;
}

/* ───────── Indexado del catálogo ───────── */

export interface IndexResult {
  products: number;
  vectors: number;
  failed: number;
}

/**
 * Calcula los embeddings de las imágenes de los productos publicados (imagen principal +
 * imagen de cada variante) con el backend configurado y reemplaza los de esos productos.
 */
export async function indexCatalogEmbeddings(
  db: AppDatabase,
  embedder: EmbeddingBackend,
  options: { productIds?: string[] } = {},
): Promise<IndexResult> {
  const { products, productVariants, productEmbeddings } = schema;
  const rows = await db
    .select({
      id: products.id,
      tenantId: products.tenantId,
      mainImageUrl: products.mainImageUrl,
    })
    .from(products)
    .where(
      and(
        eq(products.status, PUBLISHED),
        isNull(products.deletedAt),
        options.productIds ? inArray(products.id, options.productIds) : undefined,
      ),
    );
  if (rows.length === 0) return { products: 0, vectors: 0, failed: 0 };
  const variants = await db
    .select({
      id: productVariants.id,
      productId: productVariants.productId,
      imageUrl: productVariants.imageUrl,
    })
    .from(productVariants)
    .where(
      inArray(
        productVariants.productId,
        rows.map((r) => r.id),
      ),
    );

  let vectors = 0;
  let failed = 0;
  for (const p of rows) {
    const images: { url: string; variantId: string | null }[] = [];
    if (p.mainImageUrl) images.push({ url: p.mainImageUrl, variantId: null });
    for (const v of variants) {
      if (v.productId === p.id && v.imageUrl) images.push({ url: v.imageUrl, variantId: v.id });
    }
    const values: (typeof productEmbeddings.$inferInsert)[] = [];
    for (const img of images) {
      try {
        const { value } = await embedder.embedImage({ url: img.url });
        values.push({
          tenantId: p.tenantId,
          productId: p.id,
          variantId: img.variantId,
          imageUrl: img.url,
          embedding: value,
        });
      } catch {
        failed++;
      }
    }
    await db.transaction(async (tx) => {
      await tx.delete(productEmbeddings).where(eq(productEmbeddings.productId, p.id));
      if (values.length > 0) await tx.insert(productEmbeddings).values(values);
    });
    vectors += values.length;
  }
  return { products: rows.length, vectors, failed };
}

/* ───────── Búsqueda ───────── */

const FAMILY_OF_FILTER: Record<MatchCertificationFilter, keyof typeof CERTIFICATION_FAMILIES> = {
  bifma: 'ansi_bifma',
  level: 'level',
  greenguard: 'greenguard',
  cal_117: 'cal_117',
};

const certified = (codes: readonly string[]) =>
  sql`EXISTS (SELECT 1 FROM product_certifications c
               WHERE c.product_id = p.id AND c.status = 'certified'
                 AND c.standard IN (${sql.join(
                   codes.map((code) => sql`${code}`),
                   sql`, `,
                 )}))`;

/** Plazo efectivo en semanas, en SQL (mismo criterio que effectiveLeadTimeWeeks). */
const EFFECTIVE_LEAD = sql`CASE WHEN s.quickship AND s.quickship_lead_time_days IS NOT NULL
                          THEN ceil(s.quickship_lead_time_days / 7.0)::int
                          ELSE p.lead_time_weeks END`;
/** Precio "desde" exacto (mínimo de base y variantes disponibles), en SQL. */
const FROM_PRICE = sql`GREATEST(0, p.base_price + LEAST(0, COALESCE(
  (SELECT min(v.price_delta) FROM product_variants v WHERE v.product_id = p.id AND v.available), 0)))`;

/** Los filtros de respaldo como UNA expresión SQL sobre el Top 50 (true si no hay filtros). */
export function filterExpression(f: MatchFilters): SQL {
  const parts: SQL[] = [];
  if (f.applications?.length) {
    parts.push(
      sql`p.style IN (${sql.join(
        f.applications.map((a) => sql`${a}`),
        sql`, `,
      )})`,
    );
  }
  if (f.adjustableHeight) {
    parts.push(
      sql`(s.adjustable_height_range IS NOT NULL
           AND COALESCE(s.adjustable_height_range->>'adjustable', 'true') <> 'false')`,
    );
  }
  if (f.baaTaa) {
    parts.push(sql`(s.baa_taa_compliant IS TRUE OR ${certified(['BAA', 'TAA'])})`);
  }
  for (const badge of f.certifications ?? []) {
    parts.push(certified(CERTIFICATION_FAMILIES[FAMILY_OF_FILTER[badge]]));
  }
  if (f.quickship) parts.push(sql`s.quickship IS TRUE`);
  if (f.com) parts.push(sql`com.accepts IS TRUE`);
  if (f.priceMin !== undefined) parts.push(sql`${FROM_PRICE} >= ${f.priceMin}`);
  if (f.priceMax !== undefined) parts.push(sql`${FROM_PRICE} <= ${f.priceMax}`);
  if (f.maxLeadTimeWeeks !== undefined) {
    parts.push(sql`${EFFECTIVE_LEAD} <= ${f.maxLeadTimeWeeks}`);
  }
  return parts.length === 0 ? sql`true` : sql.join(parts, sql` AND `);
}

interface MatchRow extends Record<string, unknown> {
  product_id: string;
  tenant_id: string;
  image_url: string;
  variant_id: string | null;
  similarity: number;
  passes: boolean;
  sku: string;
  name: string;
  style: string | null;
  currency: string;
  availability: MatchAvailability;
  lead_time_weeks: number | null;
  lead_time_max_weeks: number | null;
  manufacturer: string;
  quickship: boolean | null;
  quickship_lead_time_days: number | null;
  baa_taa_compliant: boolean | null;
  from_price: string;
  certified: string[] | null;
}

export interface MatchResult {
  productId: string;
  sku: string;
  name: string;
  manufacturer: string;
  /** Mejor imagen del producto padre: la del vector más parecido (variante o principal). */
  imageUrl: string;
  /** Variante de esa imagen (null = imagen principal): Replace usa la misma. */
  variantId: string | null;
  /** Similitud coseno 0–1 (3 decimales). */
  similarity: number;
  price: { visibility: 'exact' | 'from'; from: string; currency: string };
  availability: MatchAvailability;
  quickship: boolean;
  quickshipDays: number | null;
  leadTime: { minWeeks: number | null; maxWeeks: number | null };
  badges: CertificationBadge[];
  baaTaa: boolean;
}

export interface MatchSearchOutput {
  /** Productos padre distintos en el Top 50 de vectores (antes de filtros). */
  total: number;
  /** Productos que pasan los filtros. */
  filteredTotal: number;
  results: MatchResult[];
  facets: {
    applications: { value: string; count: number }[];
    price: { min: number; max: number } | null;
  };
  searchMs: number;
}

/**
 * Top 50 vectores más cercanos (coseno) de la categoría → mejor vector por producto padre →
 * filtros (SQL) → re-ranking → Top 10. `linkedTenants`: tenants donde el diseñador ve precio
 * exacto; en el resto, el "desde" en banda (fromPrice), igual que la ficha.
 */
export async function searchMatches(
  db: AppDatabase,
  input: {
    queryId: string;
    category: string;
    filters: MatchFilters;
    linkedTenants: ReadonlySet<string>;
    now?: () => number;
  },
): Promise<MatchSearchOutput> {
  const clock = input.now ?? (() => performance.now());
  const started = clock();
  const rows = await db.transaction(async (tx) => {
    // Con filtro por categoría, HNSW debe mirar más candidatos para llenar el Top 50.
    await tx.execute(sql.raw(`SET LOCAL hnsw.ef_search = ${String(HNSW_EF_SEARCH)}`));
    const result = await tx.execute(sql`
      WITH q AS (
        SELECT embedding FROM finder_match_queries WHERE id = ${input.queryId}
      ),
      nearest AS (
        SELECT e.product_id, e.tenant_id, e.image_url, e.variant_id,
               1 - (e.embedding <=> (SELECT embedding FROM q)) AS similarity
          FROM product_embeddings e
          JOIN products p ON p.id = e.product_id AND p.tenant_id = e.tenant_id
         WHERE p.office_category = ${input.category}
           AND p.status = ${PUBLISHED}
           AND p.deleted_at IS NULL
         ORDER BY e.embedding <=> (SELECT embedding FROM q)
         LIMIT ${MATCH_TOP_K}
      ),
      best AS (
        SELECT DISTINCT ON (product_id) product_id, tenant_id, image_url, variant_id, similarity
          FROM nearest
         ORDER BY product_id, similarity DESC
      )
      SELECT b.product_id, b.tenant_id, b.image_url, b.variant_id, b.similarity::float8 AS similarity,
             (${filterExpression(input.filters)}) AS passes,
             p.sku, p.name, p.style, p.currency, p.availability,
             p.lead_time_weeks, p.lead_time_max_weeks,
             t.name AS manufacturer,
             s.quickship, s.quickship_lead_time_days, s.baa_taa_compliant,
             (${FROM_PRICE})::numeric(12,2)::text AS from_price,
             (SELECT array_agg(c.standard ORDER BY c.standard) FROM product_certifications c
               WHERE c.product_id = p.id AND c.status = 'certified') AS certified
        FROM best b
        JOIN products p ON p.id = b.product_id
        JOIN tenants t ON t.id = p.tenant_id
        LEFT JOIN product_specs s ON s.product_id = p.id
        LEFT JOIN product_com com ON com.product_id = p.id
    `);
    return rowsOf<MatchRow>(result);
  });

  const applications = new Map<string, number>();
  let min = Number.POSITIVE_INFINITY;
  let max = 0;
  for (const r of rows) {
    if (r.style) applications.set(r.style, (applications.get(r.style) ?? 0) + 1);
    const price = Number(r.from_price);
    min = Math.min(min, price);
    max = Math.max(max, price);
  }

  const passing = rows
    .filter((r) => r.passes)
    .map((r) => ({
      row: r,
      productId: r.product_id,
      similarity: r.similarity, // float8 → number en ambos drivers
      availability: r.availability,
      quickship: r.quickship === true,
      leadTimeWeeks: effectiveLeadTimeWeeks({
        leadTimeWeeks: r.lead_time_weeks,
        quickship: r.quickship === true,
        quickshipDays: r.quickship_lead_time_days,
      }),
    }));

  const results = rerankMatches(passing)
    .slice(0, MATCH_RESULT_LIMIT)
    .map(({ row: r, similarity }): MatchResult => {
      const exact = input.linkedTenants.has(r.tenant_id);
      const codes = r.certified ?? [];
      const badges = [
        ...new Set(
          codes.map(certificationBadgeOf).filter((b): b is CertificationBadge => b !== null),
        ),
      ];
      return {
        productId: r.product_id,
        sku: r.sku,
        name: r.name,
        manufacturer: r.manufacturer,
        imageUrl: r.image_url,
        variantId: r.variant_id,
        similarity: Math.round(similarity * 1000) / 1000,
        price: {
          visibility: exact ? 'exact' : 'from',
          from: exact ? r.from_price : fromPrice(r.from_price),
          currency: r.currency,
        },
        availability: r.availability,
        quickship: r.quickship === true,
        quickshipDays: r.quickship ? r.quickship_lead_time_days : null,
        leadTime: { minWeeks: r.lead_time_weeks, maxWeeks: r.lead_time_max_weeks },
        badges: badges.filter((b) => b !== 'baa' && b !== 'taa'),
        baaTaa: r.baa_taa_compliant === true || badges.includes('baa') || badges.includes('taa'),
      };
    });

  return {
    total: rows.length,
    filteredTotal: passing.length,
    results,
    facets: {
      applications: [...applications.entries()]
        .map(([value, count]) => ({ value, count }))
        .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value)),
      price: rows.length > 0 ? { min: Math.floor(min), max: Math.ceil(max) } : null,
    },
    searchMs: Math.round(clock() - started),
  };
}

/** Tenants con vínculo APROBADO del diseñador (precio exacto en los resultados). */
export async function approvedTenantsOf(db: AppDatabase, designerId: string) {
  const rows = await db
    .select({ tenantId: schema.designerLinks.tenantId })
    .from(schema.designerLinks)
    .where(
      and(
        eq(schema.designerLinks.designerId, designerId),
        eq(schema.designerLinks.status, 'approved'),
      ),
    );
  return new Set(rows.map((r) => r.tenantId));
}
