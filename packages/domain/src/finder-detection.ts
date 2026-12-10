import { z } from 'zod';

import { OFFICE_CATEGORY_CODES, type OfficeCategoryCode } from './vocabulary';

/**
 * Finder, paso 2 (Prompt 12): detección del mobiliario sobre la foto del espacio. Reglas que
 * comparten el servidor (qué se pide a la IA y cómo se guarda) y la UI (cómo se dibuja).
 */

/** Vocabulario de oficina: lo primero que se pide al detector (etiquetas en inglés). */
export const OFFICE_DETECTION_VOCABULARY = [
  'task chair',
  'executive chair',
  'guest chair',
  'stool',
  'lounge chair',
  'sofa',
  'ottoman',
  'height-adjustable desk',
  'executive desk',
  'workstation',
  'benching system',
  'meeting table',
  'conference table',
  'credenza',
  'pedestal',
  'storage cabinet',
  'locker',
  'acoustic panel',
  'pod',
  'booth',
  'monitor arm',
  'side table',
  'table lamp',
] as const;

/**
 * Vocabulario genérico: el fallback cuando la foto no es de una oficina (p. ej. residencial)
 * y el vocabulario de oficina no encuentra nada.
 */
export const GENERIC_DETECTION_VOCABULARY = [
  'chair',
  'armchair',
  'sofa',
  'table',
  'desk',
  'bed',
  'cabinet',
  'shelf',
  'bookcase',
  'lamp',
  'bench',
  'stool',
  'dresser',
  'tv stand',
] as const;

/**
 * Muebles del vocabulario de oficina que también hay en una casa. Si la pasada de oficina
 * SOLO encuentra estos (o nada), la foto se trata como no-oficina y se repite con el
 * vocabulario genérico.
 */
export const HOME_COMPATIBLE_LABELS: readonly string[] = [
  'stool',
  'lounge chair',
  'sofa',
  'ottoman',
  'side table',
  'table lamp',
];

/**
 * Etiqueta detectada → categoría de oficina (`office_categories`). Explícito para todo el
 * vocabulario; `bed`, `dresser` y `tv stand` no tienen equivalente de oficina (null).
 */
export const DETECTION_LABEL_CATEGORY: Readonly<Record<string, OfficeCategoryCode | null>> = {
  'task chair': 'task_seating',
  'executive chair': 'executive_seating',
  'guest chair': 'guest_seating',
  stool: 'guest_seating',
  'lounge chair': 'lounge',
  sofa: 'lounge',
  ottoman: 'lounge',
  'height-adjustable desk': 'workstation',
  'executive desk': 'private_office_desk',
  workstation: 'workstation',
  'benching system': 'benching',
  'meeting table': 'meeting_table',
  'conference table': 'meeting_table',
  credenza: 'storage',
  pedestal: 'storage',
  'storage cabinet': 'storage',
  locker: 'storage',
  'acoustic panel': 'acoustic',
  pod: 'acoustic',
  booth: 'acoustic',
  'monitor arm': 'accessory',
  'side table': 'lounge',
  'table lamp': 'accessory',
  // Genérico (fallback residencial).
  chair: 'task_seating',
  armchair: 'lounge',
  table: 'meeting_table',
  desk: 'private_office_desk',
  bed: null,
  cabinet: 'storage',
  shelf: 'storage',
  bookcase: 'storage',
  lamp: 'accessory',
  bench: 'benching',
  dresser: null,
  'tv stand': null,
};

/** Clave estable de una etiqueta (`height-adjustable desk` → `height_adjustable_desk`). */
export const detectionLabelKey = (label: string) =>
  label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

/** Confianza mínima para que un objeto de la IA se muestre (las de menos son ruido). */
export const DETECTION_MIN_CONFIDENCE = 0.3;
/** Máximo de puntos que se guardan por foto (los de más confianza). */
export const DETECTION_MAX_OBJECTS = 40;
/** Tamaño (fracción de la foto) de la caja que crea "Añadir punto". */
export const MANUAL_BOX_SIZE = 0.16;
/** Una detección `running` más vieja que esto se da por perdida (se puede volver a lanzar). */
export const DETECTION_STALE_MS = 3 * 60 * 1000;

export const DETECTION_STATUSES = ['none', 'running', 'succeeded', 'failed'] as const;
export type DetectionStatus = (typeof DETECTION_STATUSES)[number];

export const DETECTION_VOCABULARIES = ['office', 'generic'] as const;
export type DetectionVocabulary = (typeof DETECTION_VOCABULARIES)[number];

/** Por qué falló la detección (claves i18n `finder.detection.errors.*`). */
export const DETECTION_ERROR_CODES = ['timeout', 'unavailable', 'provider'] as const;
export type DetectionErrorCode = (typeof DETECTION_ERROR_CODES)[number];

const unit = z.number().min(0).max(1);
/** Caja normalizada (0–1) respecto a la foto; origen arriba a la izquierda. */
export const detectionBoxSchema = z
  .object({ x: unit, y: unit, width: unit, height: unit })
  .refine((b) => b.width > 0 && b.height > 0, 'La caja no puede ser vacía')
  .refine((b) => b.x + b.width <= 1.0001 && b.y + b.height <= 1.0001, 'La caja se sale de la foto');
export type DetectionBox = z.infer<typeof detectionBoxSchema>;

export const DETECTION_SOURCES = ['ai', 'manual'] as const;
export type DetectionSource = (typeof DETECTION_SOURCES)[number];

export const detectedObjectSchema = z.object({
  id: z.string().min(1).max(40),
  label: z.string().min(1).max(80),
  category: z.enum(OFFICE_CATEGORY_CODES).nullable(),
  /** 0–1; null en puntos manuales o si el proveedor no da puntaje. */
  confidence: z.number().min(0).max(1).nullable(),
  box: detectionBoxSchema,
  source: z.enum(DETECTION_SOURCES),
});
export type DetectedOfficeObject = z.infer<typeof detectedObjectSchema>;

export const photoDetectionSchema = z.object({
  status: z.enum(DETECTION_STATUSES),
  vocabulary: z.enum(DETECTION_VOCABULARIES).nullable(),
  objects: z.array(detectedObjectSchema),
  error: z.enum(DETECTION_ERROR_CODES).nullable(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
});
export type PhotoDetection = z.infer<typeof photoDetectionSchema>;

export const startDetectionInputSchema = z.object({
  photoId: z.uuid(),
  /** Volver a detectar aunque ya haya un resultado (los puntos manuales se conservan). */
  force: z.boolean().optional(),
});

export const addManualObjectInputSchema = z.object({
  photoId: z.uuid(),
  box: detectionBoxSchema,
  category: z.enum(OFFICE_CATEGORY_CODES),
});

export const removeObjectInputSchema = z.object({
  photoId: z.uuid(),
  objectId: z.string().min(1).max(40),
});

/** Caja de un punto manual centrada en el clic, sin salirse de la foto. */
export function manualBoxAt(cx: number, cy: number, size = MANUAL_BOX_SIZE): DetectionBox {
  const clamp = (v: number) => Math.min(Math.max(v, 0), 1 - size);
  const round = (v: number) => Number(v.toFixed(4));
  return {
    x: round(clamp(cx - size / 2)),
    y: round(clamp(cy - size / 2)),
    width: size,
    height: size,
  };
}
