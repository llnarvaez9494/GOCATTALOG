import { isAIError, type AIClient, type DetectedObject } from '@gocattalog/ai-provider';
import {
  DETECTION_MAX_OBJECTS,
  DETECTION_MIN_CONFIDENCE,
  GENERIC_DETECTION_VOCABULARY,
  HOME_COMPATIBLE_LABELS,
  OFFICE_DETECTION_VOCABULARY,
  type DetectedOfficeObject,
  type DetectionErrorCode,
  type DetectionVocabulary,
} from '@gocattalog/domain';

/**
 * Detección del mobiliario para el Finder (Prompt 12). La IA se llama SOLO a través de
 * @gocattalog/ai-provider (`forScope(...).detectObjects`): cola, cache y registro de costo.
 */
export interface FinderDetector {
  /** Proveedor configurado (stub, ultralytics, grounding-dino): se guarda con el resultado. */
  readonly provider: string;
  /** Tiempo máximo de una detección antes de darla por fallida (`timeout`). */
  readonly timeoutMs: number;
  detectObjects(
    designerId: string,
    imageUrl: string,
    labels: readonly string[],
  ): Promise<DetectedObject[]>;
}

/** 90 s: el stub tarda ~2 s; un proveedor real en cola, decenas de segundos. */
export const DETECTION_TIMEOUT_MS = 90_000;

/** Adaptador de producción/demo sobre el cliente único de IA. */
export function createFinderDetector(
  ai: Pick<AIClient, 'forScope'>,
  provider: string,
  timeoutMs = DETECTION_TIMEOUT_MS,
): FinderDetector {
  return {
    provider,
    timeoutMs,
    // tenantId null: la foto es del diseñador, todavía no hay catálogo (ver image_generations).
    detectObjects: (designerId, imageUrl, labels) =>
      ai.forScope({ tenantId: null, designerId }).detectObjects(imageUrl, labels),
  };
}

export class DetectionTimeout extends Error {
  constructor(ms: number) {
    super(`La detección no terminó en ${String(ms)} ms`);
    this.name = 'DetectionTimeout';
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new DetectionTimeout(ms));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    clearTimeout(timer);
  });
}

/** Error de la IA → código que la UI explica (`finder.detection.errors.*`). */
export function detectionErrorCode(error: unknown): DetectionErrorCode {
  if (error instanceof DetectionTimeout) return 'timeout';
  if (isAIError(error)) {
    if (error.code === 'AI_TIMEOUT') return 'timeout';
    if (error.code === 'AI_QUEUE_UNAVAILABLE' || error.code === 'AI_CONFIG_ERROR') {
      return 'unavailable';
    }
  }
  return 'provider';
}

const clamp01 = (v: number) => Math.min(Math.max(v, 0), 1);
const round4 = (v: number) => Number(v.toFixed(4));

/** Normaliza una caja del proveedor: dentro de la foto y con tamaño > 0. */
function normalizeBox(b: DetectedObject['boundingBox']) {
  const x = clamp01(b.x);
  const y = clamp01(b.y);
  const width = Math.min(clamp01(b.width), 1 - x);
  const height = Math.min(clamp01(b.height), 1 - y);
  if (width <= 0 || height <= 0) return null;
  return { x: round4(x), y: round4(y), width: round4(width), height: round4(height) };
}

/** Objetos útiles de una pasada: confianza mínima, caja válida, más confiables primero. */
function keep(objects: DetectedObject[]): DetectedObject[] {
  return objects
    .filter((o) => o.confidence === null || o.confidence >= DETECTION_MIN_CONFIDENCE)
    .filter((o) => normalizeBox(o.boundingBox) !== null)
    .sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0));
}

const HOME = new Set(HOME_COMPATIBLE_LABELS);

export interface DetectionOutcome {
  vocabulary: DetectionVocabulary;
  objects: DetectedOfficeObject[];
}

/**
 * Dos pasadas: 1) vocabulario de oficina; 2) si no apareció NINGÚN mueble propio de oficina
 * (solo sofás, mesas auxiliares, lámparas… o nada), la foto es de otro entorno y se repite con
 * el vocabulario genérico. Si el genérico tampoco encuentra nada, se queda lo de oficina.
 */
export async function detectFurniture(
  detector: FinderDetector,
  designerId: string,
  imageUrl: string,
): Promise<DetectionOutcome> {
  const run = (labels: readonly string[]) =>
    withTimeout(detector.detectObjects(designerId, imageUrl, labels), detector.timeoutMs);

  const office = keep(await run(OFFICE_DETECTION_VOCABULARY));
  let vocabulary: DetectionVocabulary = 'office';
  let found = office;
  if (!office.some((o) => !HOME.has(o.label.trim().toLowerCase()))) {
    const generic = keep(await run(GENERIC_DETECTION_VOCABULARY));
    if (generic.length > 0) {
      vocabulary = 'generic';
      found = generic;
    }
  }
  const objects = found.slice(0, DETECTION_MAX_OBJECTS).map((o, i) => ({
    id: `ai-${String(i + 1)}`,
    label: o.label.trim().toLowerCase(),
    category: o.category,
    confidence: o.confidence === null ? null : round4(clamp01(o.confidence)),
    // keep() ya descartó las cajas inválidas.
    box: normalizeBox(o.boundingBox) ?? { x: 0, y: 0, width: 1, height: 1 },
    source: 'ai' as const,
  }));
  return { vocabulary, objects };
}

/** Parte legible del nombre original para la clave de almacenamiento (`sala-vacia`). */
export function storageNameSlug(originalName: string | undefined | null): string {
  const base = (originalName ?? '').replace(/\.[a-z0-9]+$/i, '');
  const slug = base
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return slug;
}
