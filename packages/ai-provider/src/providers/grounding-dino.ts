import { fetchBytes, requestJson, type Fetch } from '../http';
import { categoryForLabel } from '../labels';
import type { ObjectStorage } from '../storage';
import type { DetectionBackend, DetectedObject } from '../types';
import { createBoxSegmentation } from './box-segmentation';

export interface GroundingDinoOptions {
  /** Base del servidor Roboflow Inference (dedicado o propio), p. ej. https://xxx.roboflow.cloud */
  url: string;
  apiKey: string;
  boxThreshold: number;
  textThreshold: number;
  costUsd: number;
  storage: ObjectStorage;
  fetch?: Fetch;
}

/** Respuesta de detección de Roboflow Inference: cajas por CENTRO en píxeles. */
interface InferResponse {
  image?: { width: number; height: number };
  predictions?: {
    x: number;
    y: number;
    width: number;
    height: number;
    confidence?: number;
    class?: string;
  }[];
}

/**
 * Grounding DINO vía Roboflow Inference: POST {url}/grounding_dino/infer con la imagen en
 * base64 y las etiquetas como texto. Roboflow no lo ofrece en su API serverless: requiere un
 * deployment dedicado o un servidor propio (GROUNDING_DINO_URL).
 */
export function createGroundingDinoDetection(options: GroundingDinoOptions): DetectionBackend {
  const http = options.fetch ?? fetch;
  const name = 'grounding-dino';
  const base = options.url.replace(/\/$/, '');
  return {
    name,
    async detectObjects(imageUrl, labels) {
      if (labels.length === 0) return { value: [], costUsd: 0 };
      const bytes = await fetchBytes(http, name, imageUrl, (u) => options.storage.read(u));
      const body = await requestJson<InferResponse>(http, name, `${base}/grounding_dino/infer`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          api_key: options.apiKey,
          image: { type: 'base64', value: Buffer.from(bytes).toString('base64') },
          text: labels,
          box_threshold: options.boxThreshold,
          text_threshold: options.textThreshold,
        }),
      });
      const width = body.image?.width ?? 0;
      const height = body.image?.height ?? 0;
      const value: DetectedObject[] =
        width > 0 && height > 0
          ? (body.predictions ?? []).map((p) => {
              const label = p.class ?? 'object';
              return {
                label,
                boundingBox: {
                  x: (p.x - p.width / 2) / width,
                  y: (p.y - p.height / 2) / height,
                  width: p.width / width,
                  height: p.height / height,
                },
                confidence: typeof p.confidence === 'number' ? p.confidence : null,
                category: categoryForLabel(label),
              };
            })
          : [];
      return { value, costUsd: options.costUsd };
    },
    segmentObject: createBoxSegmentation({ storage: options.storage, fetch: http, provider: name }),
  };
}
