import { z } from 'zod';

import type { ProductDimensions } from './product-sheet';

/**
 * Finder Replace (Prompt 16): el diseñador elige un producto del catálogo y la IA lo coloca en
 * su foto en lugar del objeto detectado. Regla de oro: SOLO productos del catálogo; el servidor
 * resuelve la imagen del producto desde la base de datos (el cliente nunca manda una URL).
 */

/** Regeneraciones por sesión de reemplazo en el plan Free (Premium: sin tope por sesión). */
export const FREE_REGENERATIONS_PER_SESSION = 3;
/** Margen alrededor de la caja detectada que la IA puede editar (cabe un producto algo mayor). */
export const REPLACE_MASK_PADDING = 0.03;
/** Borde suavizado de la máscara al componer (fracción del lado menor de la foto). */
export const REPLACE_MASK_FEATHER = 0.006;
/** Un render "running" más viejo que esto se considera colgado y se puede volver a pedir. */
export const REPLACE_STALE_MS = 3 * 60 * 1000;
/** Tiempo máximo de una generación (FLUX tarda 10–40 s). */
export const REPLACE_TIMEOUT_MS = 120_000;

export type RenderStatus = 'running' | 'succeeded' | 'failed';
export type RenderErrorCode = 'timeout' | 'unavailable' | 'provider' | 'rejected';

export const replaceStartInputSchema = z
  .object({
    photoId: z.uuid(),
    objectId: z.string().trim().min(1).max(64),
    productId: z.uuid(),
    /** Variante cuya imagen se usa (la del vector que hizo match); opcional. */
    variantId: z.uuid().optional(),
  })
  .strict();
export type ReplaceStartInput = z.infer<typeof replaceStartInputSchema>;

export const replaceSessionInputSchema = z.object({ sessionId: z.uuid() }).strict();
export const renderIdInputSchema = z.object({ renderId: z.uuid() }).strict();
export const replaceHistoryInputSchema = z.object({ projectId: z.uuid() }).strict();

export interface NormalizedBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Caja + margen, recortada a la foto: es la zona que la IA puede cambiar (y la que se compone). */
export function paddedBox(box: NormalizedBox, padding = REPLACE_MASK_PADDING): NormalizedBox {
  const x0 = Math.max(0, box.x - padding);
  const y0 = Math.max(0, box.y - padding);
  const x1 = Math.min(1, box.x + box.width + padding);
  const y1 = Math.min(1, box.y + box.height + padding);
  const r = (v: number) => Math.round(v * 1e6) / 1e6;
  return { x: r(x0), y: r(y0), width: r(Math.max(0, x1 - x0)), height: r(Math.max(0, y1 - y0)) };
}

/** Regeneraciones restantes; `null` = sin tope (Premium). */
export function regenerationsRemaining(premium: boolean, used: number): number | null {
  if (premium) return null;
  return Math.max(0, FREE_REGENERATIONS_PER_SESSION - used);
}

const pct = (v: number) => Math.round(v * 100);
const inches = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

/**
 * Contexto de escala y perspectiva para el modelo de edición: dónde está el objeto original,
 * cuánto ocupa y las medidas reales del producto, para que no aparezca una silla gigante.
 */
export function replacePromptContext(input: {
  objectLabel: string;
  box: NormalizedBox;
  productName: string;
  dimensions: ProductDimensions | null;
}): string {
  const { box } = input;
  const parts = [
    `The masked area contains a ${input.objectLabel} that occupies about ${String(pct(box.width))}% ` +
      `of the photo width and ${String(pct(box.height))}% of its height; its base is about ` +
      `${String(pct(box.y + box.height))}% from the top of the photo.`,
    `Replace it with the catalog product "${input.productName}" from image 2, exactly as shown ` +
      '(same design, materials and color). Do not invent a different product.',
  ];
  const d = input.dimensions;
  if (d) {
    const h =
      d.heightIn.min === d.heightIn.max
        ? inches(d.heightIn.min)
        : `${inches(d.heightIn.min)}-${inches(d.heightIn.max)}`;
    parts.push(
      `Real size: ${inches(d.widthIn)} in wide x ${inches(d.depthIn)} in deep x ${h} in high; ` +
        'scale it against the surrounding furniture and the original object.',
    );
  }
  parts.push(
    'Keep the original position and footprint on the same floor plane, the camera perspective, ' +
      'vanishing lines, lighting direction and contact shadows. Leave everything outside the ' +
      'mask untouched.',
  );
  return parts.join(' ');
}
