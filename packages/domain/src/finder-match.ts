import { z } from 'zod';

/**
 * Finder Match (Prompt 14): del objeto detectado en la foto a los productos del catálogo que se
 * le parecen. Embedding del recorte → pgvector (coseno) → agrupación por producto padre →
 * re-ranking por señales de negocio → filtros SQL sobre el Top 50.
 */

/** Dimensiones del embedding de imagen (igual a product_embeddings.embedding). */
export const IMAGE_EMBEDDING_DIMENSIONS = 1024;
/** Vectores más cercanos que se recuperan de pgvector (ANN). */
export const MATCH_TOP_K = 50;
/** Productos que se devuelven al frontend. */
export const MATCH_RESULT_LIMIT = 10;
/** Vida del vector de la consulta (para re-filtrar sin volver a llamar al modelo). */
export const MATCH_QUERY_TTL_MS = 30 * 60 * 1000;
/**
 * Tolerancia de similitud del re-ranking: dentro de esta distancia del mejor de su grupo, las
 * señales de negocio deciden el orden ("marginalmente menor").
 */
export const MATCH_SIMILARITY_BAND = 0.03;
/** Recorte que manda el navegador: lado mayor máximo y peso máximo. */
export const MATCH_CROP_MAX_EDGE = 512;
export const MATCH_CROP_MAX_BYTES = 1_000_000;
export const MATCH_CROP_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type MatchCropMimeType = (typeof MATCH_CROP_MIME_TYPES)[number];

/* ───────── Re-ranking ───────── */

export type MatchAvailability = 'in_stock' | 'made_to_order' | 'backorder' | 'discontinued';

export interface MatchCandidate {
  productId: string;
  /** Similitud coseno (1 − distancia `<=>` de pgvector), del mejor vector del producto. */
  similarity: number;
  availability: MatchAvailability;
  quickship: boolean;
  /** Plazo efectivo en semanas (ver effectiveLeadTimeWeeks); null = sin dato. */
  leadTimeWeeks: number | null;
}

/** In Stock (0) > Quick-ship (1) > Made to Order (2) > backorder / descontinuado (3). */
export function availabilityTier(c: Pick<MatchCandidate, 'availability' | 'quickship'>): number {
  if (c.availability === 'in_stock') return 0;
  if (c.quickship) return 1;
  if (c.availability === 'made_to_order') return 2;
  return 3;
}

/**
 * Plazo efectivo: quick-ship usa sus días (redondeados a semanas hacia arriba); si no, el
 * plazo mínimo del producto. null si no hay dato.
 */
export function effectiveLeadTimeWeeks(input: {
  leadTimeWeeks: number | null;
  quickship: boolean;
  quickshipDays: number | null;
}): number | null {
  if (input.quickship && input.quickshipDays !== null) return Math.ceil(input.quickshipDays / 7);
  return input.leadTimeWeeks;
}

/**
 * Re-ranking (en este orden): a) similitud visual, b) disponibilidad, c) plazo.
 * Los candidatos se ordenan por similitud y se agrupan en "bandas": cada banda empieza en el
 * más parecido que queda y abarca a todos los que están a ≤ MATCH_SIMILARITY_BAND de él. Dentro
 * de una banda decide la disponibilidad, luego el plazo y por último la similitud.
 */
export function rerankMatches<T extends MatchCandidate>(
  candidates: readonly T[],
  band = MATCH_SIMILARITY_BAND,
): T[] {
  const bySimilarity = [...candidates].sort(
    (a, b) => b.similarity - a.similarity || a.productId.localeCompare(b.productId),
  );
  const out: T[] = [];
  let i = 0;
  while (i < bySimilarity.length) {
    const leader = bySimilarity[i];
    if (!leader) break;
    const group: T[] = [];
    while (i < bySimilarity.length) {
      const c = bySimilarity[i];
      if (!c || c.similarity < leader.similarity - band) break;
      group.push(c);
      i++;
    }
    group.sort(
      (a, b) =>
        availabilityTier(a) - availabilityTier(b) ||
        (a.leadTimeWeeks ?? Number.POSITIVE_INFINITY) -
          (b.leadTimeWeeks ?? Number.POSITIVE_INFINITY) ||
        b.similarity - a.similarity ||
        a.productId.localeCompare(b.productId),
    );
    out.push(...group);
  }
  return out;
}

/* ───────── Filtros de respaldo ───────── */

export const MATCH_CERTIFICATION_FILTERS = ['bifma', 'level', 'greenguard', 'cal_117'] as const;
export type MatchCertificationFilter = (typeof MATCH_CERTIFICATION_FILTERS)[number];

export const matchFiltersSchema = z
  .object({
    /** Aplicación = estilo de uso del producto (products.style), entre las del Top 50. */
    applications: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
    adjustableHeight: z.boolean().optional(),
    baaTaa: z.boolean().optional(),
    certifications: z.array(z.enum(MATCH_CERTIFICATION_FILTERS)).max(4).optional(),
    quickship: z.boolean().optional(),
    com: z.boolean().optional(),
    priceMin: z.number().min(0).max(10_000_000).optional(),
    priceMax: z.number().min(0).max(10_000_000).optional(),
    maxLeadTimeWeeks: z.int().min(0).max(104).optional(),
  })
  .strict();
export type MatchFilters = z.infer<typeof matchFiltersSchema>;

export function activeFilterCount(f: MatchFilters): number {
  let n = 0;
  if (f.applications?.length) n++;
  if (f.adjustableHeight) n++;
  if (f.baaTaa) n++;
  if (f.certifications?.length) n++;
  if (f.quickship) n++;
  if (f.com) n++;
  if (f.priceMin !== undefined || f.priceMax !== undefined) n++;
  if (f.maxLeadTimeWeeks !== undefined) n++;
  return n;
}

export const matchStartInputSchema = z.object({
  photoId: z.uuid(),
  objectId: z.string().trim().min(1).max(64),
  crop: z.object({
    mimeType: z.enum(MATCH_CROP_MIME_TYPES),
    /** Recorte en base64 (sin prefijo data:). */
    base64: z
      .string()
      .min(16)
      .max(Math.ceil((MATCH_CROP_MAX_BYTES * 4) / 3) + 4)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  }),
  filters: matchFiltersSchema.optional(),
});
export const matchSearchInputSchema = z.object({
  queryId: z.uuid(),
  filters: matchFiltersSchema,
});

/* ───────── Embedding del stub (sin modelo) ───────── */

/** Hash FNV-1a de 32 bits. */
function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** PRNG mulberry32: determinista y portable. */
function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STUB_RANK = 16;
let stubBasis: Float64Array[] | null = null;
function basis(dims: number): Float64Array[] {
  if (stubBasis?.[0]?.length === dims) return stubBasis;
  const rand = prng(fnv1a('gocattalog:stub-embedding-basis'));
  stubBasis = Array.from({ length: STUB_RANK }, () => {
    const v = new Float64Array(dims);
    for (let i = 0; i < dims; i++) v[i] = rand() * 2 - 1;
    return v;
  });
  return stubBasis;
}

function weights(key: string): number[] {
  const rand = prng(fnv1a(key));
  return Array.from({ length: STUB_RANK }, () => rand());
}

/**
 * Embedding SIMULADO (sin significado visual) para el stub y el demo: vector unitario
 * determinista a partir de una clave. Vive en un subespacio de rango 16 con pesos positivos,
 * así las similitudes coseno se reparten (≈0,5–0,95) como en un modelo real. Con `anchor`,
 * mezcla 85 % de la clave ancla: claves con el mismo ancla (variantes de un producto) quedan casi
 * idénticas, como fotos del mismo modelo en otro color.
 */
export function stubImageEmbedding(
  key: string,
  anchor?: string,
  dims = IMAGE_EMBEDDING_DIMENSIONS,
): number[] {
  const w = weights(key);
  const a = anchor ? weights(anchor) : null;
  const mix = w.map((v, k) => (a ? 0.85 * (a[k] ?? 0) + 0.15 * v : v));
  const b = basis(dims);
  const out = new Array<number>(dims).fill(0);
  for (let k = 0; k < STUB_RANK; k++) {
    const bk = b[k];
    const wk = mix[k] ?? 0;
    if (!bk) continue;
    for (let i = 0; i < dims; i++) out[i] = (out[i] ?? 0) + wk * (bk[i] ?? 0);
  }
  const norm = Math.hypot(...out) || 1;
  return out.map((v) => v / norm);
}

/** Similitud coseno entre dos vectores (tests y validación). */
export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}
