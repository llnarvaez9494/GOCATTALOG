import { z } from 'zod';

import { SPACE_PHOTO_CONTENT_TYPES, SPACE_PHOTO_MAX_BYTES } from './finder';

/**
 * Project Boards (Prompt 19): tableros tipo Pinterest del diseñador, con secciones y pines
 * (producto del catálogo, imagen subida o imagen generada por la IA del Finder) y un enlace de
 * presentación para el cliente, SIN precios.
 */
export const BOARD_PIN_TYPES = ['external_image', 'product', 'ai_generation'] as const;
export type BoardPinType = (typeof BOARD_PIN_TYPES)[number];

export const MAX_BOARDS_PER_DESIGNER = 100;
export const MAX_SECTIONS_PER_BOARD = 30;
export const MAX_PINS_PER_BOARD = 300;
/** Vigencia de las URLs firmadas de imágenes privadas en el enlace público. */
export const BOARD_PUBLIC_URL_TTL_SECONDS = 3600;
/** 24 bytes aleatorios en base64url = 32 caracteres. */
export const SHARE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;

export const BOARD_ERRORS = {
  BOARD_NOT_FOUND: 'BOARD_NOT_FOUND',
  SECTION_NOT_FOUND: 'SECTION_NOT_FOUND',
  PIN_NOT_FOUND: 'PIN_NOT_FOUND',
  IMAGE_NOT_FOUND: 'IMAGE_NOT_FOUND',
  PRODUCT_NOT_AVAILABLE: 'PRODUCT_NOT_AVAILABLE',
  PRODUCT_WITHOUT_IMAGE: 'PRODUCT_WITHOUT_IMAGE',
  RENDER_NOT_FOUND: 'RENDER_NOT_FOUND',
  IMAGE_NOT_READY: 'IMAGE_NOT_READY',
  ORDER_STALE: 'ORDER_STALE',
  LIMIT_REACHED: 'LIMIT_REACHED',
  UPLOAD_MISSING: 'UPLOAD_MISSING',
  TOO_LARGE: 'TOO_LARGE',
  UNSUPPORTED_TYPE: 'UNSUPPORTED_TYPE',
} as const;

const boardName = z.string().trim().min(1).max(120);
const boardDescription = z.string().trim().max(1000);
const sectionName = z.string().trim().min(1).max(60);
const pinNotes = z.string().trim().max(500);

export const boardIdInputSchema = z.strictObject({ boardId: z.uuid() });
export const pinIdInputSchema = z.strictObject({ pinId: z.uuid() });

export const createBoardInputSchema = z.strictObject({
  name: boardName,
  description: boardDescription.optional(),
  isPublic: z.boolean(),
});
export type CreateBoardInput = z.infer<typeof createBoardInputSchema>;

export const updateBoardInputSchema = z.strictObject({
  boardId: z.uuid(),
  name: boardName.optional(),
  description: boardDescription.nullable().optional(),
});

export const setVisibilityInputSchema = z.strictObject({
  boardId: z.uuid(),
  isPublic: z.boolean(),
});

export const setCoverInputSchema = z.strictObject({
  boardId: z.uuid(),
  pinId: z.uuid().nullable(),
});

export const createSectionInputSchema = z.strictObject({ boardId: z.uuid(), name: sectionName });
export const renameSectionInputSchema = z.strictObject({ sectionId: z.uuid(), name: sectionName });
export const sectionIdInputSchema = z.strictObject({ sectionId: z.uuid() });
export const reorderSectionsInputSchema = z.strictObject({
  boardId: z.uuid(),
  sectionIds: z.array(z.uuid()).max(MAX_SECTIONS_PER_BOARD),
});

const pinTarget = {
  sectionId: z.uuid().nullable().optional(),
  notes: pinNotes.optional(),
};
export const addPinInputSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('product'),
    boardId: z.uuid(),
    productId: z.uuid(),
    variantId: z.uuid().optional(),
    ...pinTarget,
  }),
  z.strictObject({
    type: z.literal('ai_generation'),
    boardId: z.uuid(),
    renderId: z.uuid(),
    ...pinTarget,
  }),
  // La imagen ya sabe a qué tablero pertenece (se subió para él).
  z.strictObject({ type: z.literal('external_image'), imageId: z.uuid(), ...pinTarget }),
]);
export type AddPinInput = z.infer<typeof addPinInputSchema>;

export const updatePinInputSchema = z.strictObject({
  pinId: z.uuid(),
  notes: pinNotes.nullable(),
});

/** "Mover a sección" (null = sin sección); index = posición destino (por defecto, al final). */
export const movePinInputSchema = z.strictObject({
  pinId: z.uuid(),
  sectionId: z.uuid().nullable(),
  index: z.int().min(0).max(MAX_PINS_PER_BOARD).optional(),
});

/** Orden completo de UNA sección (arrastrar y soltar o botones ↑/↓). */
export const reorderPinsInputSchema = z.strictObject({
  boardId: z.uuid(),
  sectionId: z.uuid().nullable(),
  pinIds: z
    .array(z.uuid())
    .max(MAX_PINS_PER_BOARD)
    .refine((ids) => new Set(ids).size === ids.length, 'ids repetidos'),
});

export const createBoardImageUploadInputSchema = z.strictObject({
  boardId: z.uuid(),
  contentType: z.enum(SPACE_PHOTO_CONTENT_TYPES),
  sizeBytes: z.int().min(1).max(SPACE_PHOTO_MAX_BYTES),
  originalName: z.string().trim().max(200).optional(),
});

export const boardImageIdInputSchema = z.strictObject({ imageId: z.uuid() });

export const searchBoardProductsInputSchema = z.strictObject({
  query: z.string().trim().max(80),
  limit: z.int().min(1).max(24).optional(),
});

const shareToken = z.string().regex(SHARE_TOKEN_PATTERN);
export const publicBoardInputSchema = z.strictObject({
  token: shareToken,
  viewerId: z.uuid().optional(),
});
export const publicLikeInputSchema = z.strictObject({
  token: shareToken,
  pinId: z.uuid(),
  viewerId: z.uuid(),
  liked: z.boolean(),
});

/**
 * Lo ÚNICO que ve el cliente en el enlace público. Sin precios, márgenes, moneda, SKU,
 * fabricante, notas internas ni claves de almacenamiento. z.object descarta cualquier clave
 * extra: es una segunda barrera además de construir el objeto campo por campo.
 */
export const publicBoardPinSchema = z.object({
  id: z.uuid(),
  sectionId: z.uuid().nullable(),
  type: z.enum(BOARD_PIN_TYPES),
  title: z.string().nullable(),
  imageUrl: z.string().min(1),
  width: z.int().nullable(),
  height: z.int().nullable(),
  likes: z.int().min(0),
  likedByMe: z.boolean(),
});
export const publicBoardSchema = z.object({
  name: z.string(),
  description: z.string().nullable(),
  sections: z.array(z.object({ id: z.uuid(), name: z.string() })),
  pins: z.array(publicBoardPinSchema),
});
export type PublicBoard = z.infer<typeof publicBoardSchema>;
export type PublicBoardPin = z.infer<typeof publicBoardPinSchema>;

/** Mueve `id` a la posición `toIndex` (acotada) y devuelve el nuevo orden. */
export function movePinOrder(ids: readonly string[], id: string, toIndex: number): string[] {
  const from = ids.indexOf(id);
  if (from < 0) return [...ids];
  const rest = ids.filter((x) => x !== id);
  const to = Math.max(0, Math.min(rest.length, Math.trunc(toIndex)));
  return [...rest.slice(0, to), id, ...rest.slice(to)];
}

/** Botones accesibles ↑/↓: un paso, sin salir de los bordes. */
export function movePinStep(ids: readonly string[], id: string, delta: -1 | 1): string[] {
  const from = ids.indexOf(id);
  if (from < 0) return [...ids];
  return movePinOrder(ids, id, from + delta);
}

/**
 * Masonry con CSS grid (filas de `rowUnitPx`): cuántas filas ocupa una tarjeta de ancho
 * `columnPx` para una imagen de `width`×`height` (+ `extraPx` de pie). Sin medidas = cuadrada.
 */
export function masonryRowSpan(
  width: number | null | undefined,
  height: number | null | undefined,
  opts: { columnPx: number; rowUnitPx: number; gapPx: number; extraPx?: number },
): number {
  const ratio = width && height && width > 0 && height > 0 ? height / width : 1;
  const clamped = Math.min(3, Math.max(0.4, ratio));
  const px = opts.columnPx * clamped + (opts.extraPx ?? 0);
  return Math.max(1, Math.ceil((px + opts.gapPx) / (opts.rowUnitPx + opts.gapPx)));
}
