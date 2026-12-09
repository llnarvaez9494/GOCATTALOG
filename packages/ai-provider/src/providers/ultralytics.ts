import { AIError } from '../errors';
import { fetchBytes, requestJson, type Fetch } from '../http';
import { contentTypeOf } from '../image';
import { categoryForLabel } from '../labels';
import type { ObjectStorage } from '../storage';
import type { DetectionBackend, DetectedObject } from '../types';
import { createBoxSegmentation } from './box-segmentation';

export interface UltralyticsOptions {
  apiKey: string;
  apiUrl: string;
  model: string;
  costUsd: number;
  storage: ObjectStorage;
  fetch?: Fetch;
}

/** Respuesta de POST /v1/predict (VLM, clases por texto). */
interface PredictResponse {
  images?: {
    shape?: [number, number];
    results?: {
      name?: string;
      class?: number;
      confidence?: number;
      box?: { x1: number; y1: number; x2: number; y2: number };
    }[];
  }[];
}

/** El endpoint rechaza peticiones multipart de más de 4,5 MB. */
const MAX_UPLOAD_BYTES = 4_400_000;

/**
 * Ultralytics VLM: detección zero-shot (sin entrenar) a partir de nombres de clase.
 * POST {apiUrl}/predict, multipart: model, file, classes (repetido), normalize=true.
 * Devuelve cajas x1,y1,x2,y2 normalizadas y SIN puntaje de confianza.
 */
export function createUltralyticsDetection(options: UltralyticsOptions): DetectionBackend {
  const http = options.fetch ?? fetch;
  const name = `ultralytics:${options.model}`;
  return {
    name,
    async detectObjects(imageUrl, labels) {
      if (labels.length === 0) return { value: [], costUsd: 0 };
      const bytes = await fetchBytes(http, name, imageUrl, (u) => options.storage.read(u));
      if (bytes.byteLength > MAX_UPLOAD_BYTES) {
        throw new AIError(
          'AI_PROVIDER_REJECTED',
          'Imagen demasiado grande para Ultralytics (máx. 4,5 MB)',
          {
            retryable: false,
          },
        );
      }
      const form = new FormData();
      form.append('model', options.model);
      form.append('file', new Blob([Buffer.from(bytes)], { type: contentTypeOf(bytes) }), 'image');
      for (const label of labels.slice(0, 200)) form.append('classes', label);
      form.append('normalize', 'true');

      const body = await requestJson<PredictResponse>(http, name, `${options.apiUrl}/predict`, {
        method: 'POST',
        headers: { authorization: `Bearer ${options.apiKey}` },
        body: form,
      });
      const value: DetectedObject[] = (body.images?.[0]?.results ?? []).flatMap((r) => {
        if (!r.box) return [];
        const label = r.name ?? labels[r.class ?? -1] ?? 'object';
        const { x1, y1, x2, y2 } = r.box;
        return [
          {
            label,
            boundingBox: { x: x1, y: y1, width: x2 - x1, height: y2 - y1 },
            confidence: typeof r.confidence === 'number' ? r.confidence : null,
            category: categoryForLabel(label),
          },
        ];
      });
      return { value, costUsd: options.costUsd };
    },
    segmentObject: createBoxSegmentation({ storage: options.storage, fetch: http, provider: name }),
  };
}
