import { isAIError, type AIClient, type ObjectStorage } from '@gocattalog/ai-provider';
import { and, eq, isNull, schema, type AppDatabase } from '@gocattalog/db';
import {
  parseDimensions,
  REPLACE_MASK_FEATHER,
  REPLACE_TIMEOUT_MS,
  type NormalizedBox,
  type ProductDimensions,
  type RenderErrorCode,
} from '@gocattalog/domain';
import sharp from 'sharp';

/**
 * Finder Replace (Prompt 16). La IA se llama SOLO a través de @gocattalog/ai-provider
 * (`segment_object` + `replace_object`: cola, cache y costo en image_generations).
 * Después, el servidor compone: solo los píxeles dentro de la máscara vienen de la imagen
 * generada; todo lo demás se copia de la foto original. Así el resto de la foto queda intacto
 * aunque el proveedor altere algo fuera de la zona.
 */

/** Publicado = mismo criterio que el catálogo, la ficha y Finder Match. */
const PUBLISHED = 'active';

export const REPLACE_ERRORS = {
  PHOTO_NOT_FOUND: 'PHOTO_NOT_FOUND',
  OBJECT_NOT_FOUND: 'OBJECT_NOT_FOUND',
  NO_CATEGORY: 'NO_CATEGORY',
  /** El producto no existe, no está publicado o fue borrado: no es del catálogo. */
  PRODUCT_NOT_IN_CATALOG: 'PRODUCT_NOT_IN_CATALOG',
  /** La variante no es de ese producto o no está disponible. */
  VARIANT_NOT_IN_CATALOG: 'VARIANT_NOT_IN_CATALOG',
  /** El producto es de otra categoría que el objeto (p. ej. un archivero por una silla). */
  CATEGORY_MISMATCH: 'CATEGORY_MISMATCH',
  PRODUCT_WITHOUT_IMAGE: 'PRODUCT_WITHOUT_IMAGE',
  SESSION_NOT_FOUND: 'SESSION_NOT_FOUND',
  RENDER_NOT_FOUND: 'RENDER_NOT_FOUND',
  RENDER_IN_PROGRESS: 'RENDER_IN_PROGRESS',
  /** Plan Free sin regeneraciones en esta sesión → modal de Premium (Prompt 20). */
  REGENERATION_LIMIT: 'REGENERATION_LIMIT',
} as const;
export type ReplaceErrorCode = (typeof REPLACE_ERRORS)[keyof typeof REPLACE_ERRORS];

export class CatalogValidationError extends Error {
  constructor(readonly code: ReplaceErrorCode) {
    super(code);
    this.name = 'CatalogValidationError';
  }
}

/* ───────── Producto del catálogo (la única fuente de la imagen) ───────── */

export interface CatalogProduct {
  id: string;
  tenantId: string;
  sku: string;
  name: string;
  manufacturer: string;
  officeCategory: string | null;
  variantId: string | null;
  /** Imagen que se manda a la IA: SIEMPRE leída de la base, nunca del cliente. */
  imageUrl: string;
  dimensions: ProductDimensions | null;
}

/**
 * Valida que el producto (y la variante) existan en el catálogo publicado y sean de la misma
 * categoría que el objeto. Devuelve la imagen desde la base: la de la variante si se eligió y
 * tiene foto; si no, la principal o la primera variante disponible con foto.
 */
export async function resolveCatalogProduct(
  db: AppDatabase,
  input: { productId: string; variantId?: string | null; category: string },
): Promise<CatalogProduct> {
  const { products, productVariants, productSpecs, tenants } = schema;
  const [p] = await db
    .select({
      id: products.id,
      tenantId: products.tenantId,
      sku: products.sku,
      name: products.name,
      officeCategory: products.officeCategory,
      mainImageUrl: products.mainImageUrl,
      manufacturer: tenants.name,
      dimensionsJson: productSpecs.dimensionsJson,
      adjustableHeightRange: productSpecs.adjustableHeightRange,
    })
    .from(products)
    .innerJoin(tenants, eq(tenants.id, products.tenantId))
    .leftJoin(productSpecs, eq(productSpecs.productId, products.id))
    .where(
      and(
        eq(products.id, input.productId),
        eq(products.status, PUBLISHED),
        isNull(products.deletedAt),
      ),
    )
    .limit(1);
  if (!p) throw new CatalogValidationError(REPLACE_ERRORS.PRODUCT_NOT_IN_CATALOG);
  if (p.officeCategory !== input.category) {
    throw new CatalogValidationError(REPLACE_ERRORS.CATEGORY_MISMATCH);
  }

  const variants = await db
    .select({
      id: productVariants.id,
      imageUrl: productVariants.imageUrl,
      available: productVariants.available,
    })
    .from(productVariants)
    .where(eq(productVariants.productId, p.id));

  let variantId: string | null = null;
  let imageUrl: string | null = null;
  if (input.variantId) {
    const v = variants.find((x) => x.id === input.variantId);
    if (!v?.available) throw new CatalogValidationError(REPLACE_ERRORS.VARIANT_NOT_IN_CATALOG);
    variantId = v.id;
    imageUrl = v.imageUrl;
  }
  imageUrl ??= p.mainImageUrl ?? variants.find((v) => v.available && v.imageUrl)?.imageUrl ?? null;
  if (!imageUrl) throw new CatalogValidationError(REPLACE_ERRORS.PRODUCT_WITHOUT_IMAGE);

  return {
    id: p.id,
    tenantId: p.tenantId,
    sku: p.sku,
    name: p.name,
    manufacturer: p.manufacturer,
    officeCategory: p.officeCategory,
    variantId,
    imageUrl,
    dimensions: parseDimensions(p.dimensionsJson, p.adjustableHeightRange),
  };
}

/* ───────── IA (vía ai-provider) ───────── */

export interface FinderReplacer {
  /** Proveedor de edición configurado (stub, flux): se guarda con cada render. */
  readonly provider: string;
  readonly timeoutMs: number;
  /**
   * Máscara del objeto + reemplazo. Devuelve los bytes de la imagen generada y el costo total
   * (también registrado por ai-provider en image_generations, una fila por operación).
   */
  generate(input: {
    scope: { tenantId: string; designerId: string };
    photoUrl: string;
    box: NormalizedBox;
    productImageUrl: string;
    productId: string;
    variantId: string | null;
    prompt: string;
    attempt: number;
  }): Promise<{ bytes: Uint8Array; costUsd: number }>;
  /**
   * Chat IA (Prompt 18): máscara de la zona + `chat_edit` sobre la imagen actual, con la
   * instrucción YA armada por plantilla (nunca el texto libre del diseñador) y el contexto del
   * producto. Costo de cada operación en image_generations (`segment_object`, `chat_edit`).
   */
  chatEdit(input: {
    scope: { tenantId: string; designerId: string };
    imageUrl: string;
    area: NormalizedBox;
    instruction: string;
    productId: string;
    variantId: string | null;
  }): Promise<{ bytes: Uint8Array; costUsd: number }>;
}

/** Lee la imagen que dejó la IA: del storage de ai-provider o, si es http(s), por red. */
async function readResult(storage: ObjectStorage, url: string, http: typeof fetch) {
  const local = await storage.read(url);
  if (local) return local;
  if (!/^https?:\/\//i.test(url)) throw new Error('Resultado de la IA ilegible');
  const res = await http(url);
  if (!res.ok) throw new Error(`Resultado de la IA: HTTP ${String(res.status)}`);
  return new Uint8Array(await res.arrayBuffer());
}

export function createFinderReplacer(
  ai: Pick<AIClient, 'run'>,
  storage: ObjectStorage,
  provider: string,
  options: { timeoutMs?: number; fetch?: typeof fetch } = {},
): FinderReplacer {
  const http = options.fetch ?? fetch;
  return {
    provider,
    timeoutMs: options.timeoutMs ?? REPLACE_TIMEOUT_MS,
    async generate(input) {
      const mask = await ai.run({
        operation: 'segment_object',
        scope: input.scope,
        args: { imageUrl: input.photoUrl, boundingBox: input.box },
      });
      const render = await ai.run({
        operation: 'replace_object',
        scope: input.scope,
        args: {
          imageUrl: input.photoUrl,
          maskUrl: mask.value as string,
          productImageUrl: input.productImageUrl,
          options: {
            productId: input.productId,
            ...(input.variantId ? { variant: { variantId: input.variantId } } : {}),
            prompt: input.prompt,
            // Regeneraciones: otra clave de cache (si no, devolvería el mismo render).
            ...(input.attempt > 0 ? { seed: input.attempt } : {}),
          },
        },
      });
      const bytes = await readResult(storage, render.value as string, http);
      return { bytes, costUsd: Number((mask.costUsd + render.costUsd).toFixed(4)) };
    },
    async chatEdit(input) {
      const mask = await ai.run({
        operation: 'segment_object',
        scope: input.scope,
        args: { imageUrl: input.imageUrl, boundingBox: input.area },
      });
      const edit = await ai.run({
        operation: 'chat_edit',
        scope: input.scope,
        args: {
          imageUrl: input.imageUrl,
          instruction: input.instruction,
          context: {
            productId: input.productId,
            ...(input.variantId ? { variant: { variantId: input.variantId } } : {}),
            maskUrl: mask.value as string,
          },
        },
      });
      const bytes = await readResult(storage, edit.value as string, http);
      return { bytes, costUsd: Number((mask.costUsd + edit.costUsd).toFixed(4)) };
    },
  };
}

export class ReplaceTimeout extends Error {
  constructor(ms: number) {
    super(`El reemplazo no terminó en ${String(ms)} ms`);
    this.name = 'ReplaceTimeout';
  }
}

export function withReplaceTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new ReplaceTimeout(ms));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    clearTimeout(timer);
  });
}

/** Error de la generación → código que la UI explica (`finder.replace.errors.*`). */
export function renderErrorCode(error: unknown): RenderErrorCode {
  if (error instanceof ReplaceTimeout) return 'timeout';
  if (isAIError(error)) {
    if (error.code === 'AI_TIMEOUT') return 'timeout';
    if (error.code === 'AI_QUEUE_UNAVAILABLE' || error.code === 'AI_CONFIG_ERROR') {
      return 'unavailable';
    }
    if (error.code === 'AI_PROVIDER_REJECTED') return 'rejected';
  }
  return 'provider';
}

/* ───────── Composición (el resto de la foto queda intacto) ───────── */

export interface ComposedImage {
  bytes: Uint8Array;
  contentType: 'image/png' | 'image/jpeg';
  width: number;
  height: number;
}

/**
 * Foto original + imagen generada → resultado. Fuera de la caja (con margen) cada píxel es el
 * de la original; dentro, el de la generada, con un borde suavizado HACIA ADENTRO (nunca sale
 * de la caja). Una original PNG se guarda en PNG (idéntica píxel a píxel fuera de la zona);
 * JPEG/WEBP se guarda en JPEG de alta calidad.
 */
export async function composeReplacement(input: {
  original: Uint8Array;
  generated: Uint8Array;
  box: NormalizedBox;
  feather?: number;
}): Promise<ComposedImage> {
  const base = sharp(input.original).rotate();
  const meta = await sharp(input.original).metadata();
  const { data: orig, info } = await base.removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width;
  const H = info.height;
  const gen = await sharp(input.generated)
    .rotate()
    .removeAlpha()
    .resize(W, H, { fit: 'fill' })
    .raw()
    .toBuffer();

  const x0 = Math.max(0, Math.floor(input.box.x * W));
  const y0 = Math.max(0, Math.floor(input.box.y * H));
  const x1 = Math.min(W, Math.ceil((input.box.x + input.box.width) * W));
  const y1 = Math.min(H, Math.ceil((input.box.y + input.box.height) * H));
  // Borde suave: alfa sube de 0 a 1 en `ramp` píxeles desde el borde de la caja hacia adentro.
  const ramp = Math.max(1, Math.round((input.feather ?? REPLACE_MASK_FEATHER) * Math.min(W, H)));
  const out = Buffer.from(orig);
  for (let y = y0; y < y1; y++) {
    const dy = Math.min(y - y0, y1 - 1 - y);
    for (let x = x0; x < x1; x++) {
      const d = Math.min(dy, x - x0, x1 - 1 - x);
      const a = Math.min(1, (d + 1) / ramp);
      const i = (y * W + x) * 3;
      for (let c = 0; c < 3; c++) {
        const o = orig[i + c] ?? 0;
        const g = gen[i + c] ?? 0;
        out[i + c] = Math.round(o + (g - o) * a);
      }
    }
  }
  const raw = sharp(out, { raw: { width: W, height: H, channels: 3 } });
  if (meta.format === 'png') {
    return {
      bytes: new Uint8Array(await raw.png().toBuffer()),
      contentType: 'image/png',
      width: W,
      height: H,
    };
  }
  return {
    bytes: new Uint8Array(await raw.jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toBuffer()),
    contentType: 'image/jpeg',
    width: W,
    height: H,
  };
}
