import type { OfficeCategoryCode, RawProduct } from '@gocattalog/domain';

/** Caja normalizada (0–1) respecto a la imagen: origen arriba a la izquierda. */
export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DetectedObject {
  label: string;
  boundingBox: BoundingBox;
  /**
   * Confianza 0–1. `null` cuando el proveedor no la entrega (Ultralytics VLM no devuelve
   * puntaje en modelos con clases por texto).
   */
  confidence: number | null;
  /** Categoría de oficina inferida de la etiqueta; null si no corresponde a ninguna. */
  category: OfficeCategoryCode | null;
}

export interface ReplaceObjectOptions {
  /** Producto que se coloca: se usa para la clave de cache `variant:{productId}:{hash}`. */
  productId: string;
  /** Atributos de la variante (acabado, tapizado…): parte del hash de la variante. */
  variant?: Record<string, string | number | boolean>;
  /** Indicaciones extra para el modelo de edición. */
  prompt?: string;
  /**
   * Número de intento (regeneración). Solo entra en la clave de cache: sin él, "Regenerar"
   * devolvería el mismo render cacheado. NO se envía a FLUX 3.1 (rechaza campos desconocidos);
   * cada llamada a FLUX ya produce una variación distinta.
   */
  seed?: number;
}

export interface ChatEditContext {
  /** Si la edición es sobre el render de un producto, se cachea por variante. */
  productId?: string;
  variant?: Record<string, string | number | boolean>;
  /** Restringe la edición a una zona (solo cambian los píxeles blancos de la máscara). */
  maskUrl?: string;
  /** Historial breve de instrucciones previas (para coherencia). */
  history?: string[];
}

/**
 * Interfaz única de IA de Gocattalog. Ningún componente de UI llama a un proveedor: todo
 * pasa por aquí (y, en la app, por la cola: ver `createAI`).
 */
export interface AIProvider {
  detectObjects(imageUrl: string, labels: readonly string[]): Promise<DetectedObject[]>;
  segmentObject(imageUrl: string, boundingBox: BoundingBox): Promise<string>;
  replaceObject(
    imageUrl: string,
    maskUrl: string,
    productImageUrl: string,
    options: ReplaceObjectOptions,
  ): Promise<string>;
  chatEdit(imageUrl: string, instruction: string, context?: ChatEditContext): Promise<string>;
}

export const AI_OPERATIONS = [
  'detect_objects',
  'segment_object',
  'replace_object',
  'chat_edit',
] as const;
export type AIOperation = (typeof AI_OPERATIONS)[number];

/** Resultado de un backend con su costo real (o simulado en el stub). */
export interface Metered<T> {
  value: T;
  costUsd: number;
}

/** Backend de detección + segmentación (stub, Ultralytics VLM o Grounding DINO). */
export interface DetectionBackend {
  readonly name: string;
  detectObjects(imageUrl: string, labels: readonly string[]): Promise<Metered<DetectedObject[]>>;
  segmentObject(imageUrl: string, boundingBox: BoundingBox): Promise<Metered<string>>;
}

/** Backend de edición por máscara (stub o FLUX 3.1). */
export interface EditBackend {
  readonly name: string;
  replaceObject(
    imageUrl: string,
    maskUrl: string,
    productImageUrl: string,
    options: ReplaceObjectOptions,
  ): Promise<Metered<string>>;
  chatEdit(
    imageUrl: string,
    instruction: string,
    context?: ChatEditContext,
  ): Promise<Metered<string>>;
}

/** Imagen a convertir en embedding: una URL (catálogo) o bytes (recorte de la foto). */
export type ImageEmbeddingInput =
  { url: string } | { bytes: Uint8Array; mimeType: 'image/jpeg' | 'image/png' | 'image/webp' };

/** Backend de embeddings de imagen (stub o Jina CLIP v2): vector de 1024 dimensiones. */
export interface EmbeddingBackend {
  readonly name: string;
  readonly model: string;
  embedImage(input: ImageEmbeddingInput): Promise<Metered<number[]>>;
}

/** Quién pide la operación: a quién se le imputa el costo en image_generations. */
export interface AIScope {
  /**
   * Tenant del catálogo en el que trabaja el diseñador. `null` = trabajo propio del diseñador
   * que todavía no toca ningún catálogo (Finder: detectar el mobiliario de su foto).
   */
  tenantId: string | null;
  /** designers.id (no users.id). */
  designerId: string;
}

/** Datos de un job de la cola (serializables). */
export type AIJobData =
  | {
      operation: 'detect_objects';
      scope: AIScope;
      args: { imageUrl: string; labels: string[] };
    }
  | {
      operation: 'segment_object';
      scope: AIScope;
      args: { imageUrl: string; boundingBox: BoundingBox };
    }
  | {
      operation: 'replace_object';
      scope: AIScope;
      args: {
        imageUrl: string;
        maskUrl: string;
        productImageUrl: string;
        options: ReplaceObjectOptions;
      };
    }
  | {
      operation: 'chat_edit';
      scope: AIScope;
      args: { imageUrl: string; instruction: string; context?: ChatEditContext };
    };

export type AIJobValue<O extends AIOperation> = O extends 'detect_objects'
  ? DetectedObject[]
  : string;

/** Resultado de un job: el valor más los datos de costo que quedaron registrados. */
export interface AIJobResult<T = unknown> {
  value: T;
  provider: string;
  costUsd: number;
  cached: boolean;
}

/* ───────── Extracción de catálogos (Prompt 08) ───────── */

/** Texto de una página de PDF (líneas separadas por 
). */
export interface PdfPageText {
  page: number;
  text: string;
}

export interface ExtractionInput {
  pages: PdfPageText[];
  hints: { categories: readonly string[]; currency: string };
}

/**
 * Extrae productos de texto de un catálogo. Devuelve SOLO textos literales con su página: el
 * mapeo a códigos (categoría, certificaciones, precio…) lo hace @gocattalog/catalog-import.
 */
export interface ExtractionBackend {
  readonly name: string;
  extractCatalog(input: ExtractionInput, signal?: AbortSignal): Promise<Metered<RawProduct[]>>;
}
