import { createHash } from 'node:crypto';

import { IMAGE_EMBEDDING_DIMENSIONS, stubImageEmbedding } from '@gocattalog/domain';

import { AIError } from '../errors';
import { requestJson, type Fetch } from '../http';
import type { EmbeddingBackend, ImageEmbeddingInput, Metered } from '../types';

const toBase64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

function checkVector(provider: string, v: unknown): number[] {
  if (
    !Array.isArray(v) ||
    v.length !== IMAGE_EMBEDDING_DIMENSIONS ||
    !v.every((x) => typeof x === 'number' && Number.isFinite(x))
  ) {
    throw new AIError(
      'AI_PROVIDER_ERROR',
      `${provider}: el embedding no tiene ${String(IMAGE_EMBEDDING_DIMENSIONS)} dimensiones numéricas`,
      { retryable: false, details: { provider } },
    );
  }
  return v as number[];
}

/**
 * Stub (sin modelo, sin red): vector determinista SIN significado visual.
 *  - bytes → clave = sha256 del recorte;
 *  - url   → clave = la URL, anclada a su carpeta: imágenes de un mismo producto (variantes en
 *            .../<sku>/variant-n.jpg) quedan casi idénticas, como pasaría con un modelo real.
 */
export function createStubEmbedding(): EmbeddingBackend {
  return {
    name: 'stub',
    model: 'stub-embedding-v1',
    embedImage(input: ImageEmbeddingInput): Promise<Metered<number[]>> {
      if ('url' in input) {
        const folder = input.url.replace(/[?#].*$/, '').replace(/\/[^/]*$/, '');
        return Promise.resolve({ value: stubImageEmbedding(input.url, folder), costUsd: 0 });
      }
      const key = createHash('sha256').update(input.bytes).digest('hex');
      return Promise.resolve({ value: stubImageEmbedding(key), costUsd: 0 });
    },
  };
}

interface JinaEmbeddingResponse {
  data?: { embedding?: unknown }[];
  usage?: { total_tokens?: number };
}

/**
 * Jina CLIP v2 (modelo CLIP multimodal) por su API de embeddings: imagen como URL o base64,
 * salida de 1024 dimensiones normalizada. Costo = tokens × tarifa configurada.
 */
export function createJinaEmbedding(options: {
  apiKey: string;
  apiUrl: string;
  model: string;
  usdPerMTok: number;
  fetch?: Fetch;
}): EmbeddingBackend {
  const http = options.fetch ?? fetch;
  return {
    name: 'jina',
    model: options.model,
    async embedImage(input) {
      const image = 'url' in input ? input.url : toBase64(input.bytes);
      const body = await requestJson<JinaEmbeddingResponse>(http, 'jina', options.apiUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${options.apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          model: options.model,
          dimensions: IMAGE_EMBEDDING_DIMENSIONS,
          normalized: true,
          embedding_type: 'float',
          input: [{ image }],
        }),
      });
      const value = checkVector('jina', body.data?.[0]?.embedding);
      const tokens = body.usage?.total_tokens ?? 0;
      return { value, costUsd: (tokens / 1_000_000) * options.usdPerMTok };
    },
  };
}
