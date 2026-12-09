import { createHash } from 'node:crypto';

import { AIError } from '../errors';
import { fetchBytes, type Fetch } from '../http';
import { boxMaskPng, readImageSize } from '../image';
import type { ObjectStorage } from '../storage';
import type { BoundingBox, Metered } from '../types';

/**
 * Segmentación de los backends reales: máscara rectangular del tamaño exacto de la imagen,
 * generada localmente (sin costo de API). Con FLUX solo se editan los píxeles de la caja;
 * una máscara por silueta (SAM) puede enchufarse aquí sin cambiar la interfaz.
 */
export function createBoxSegmentation(deps: {
  storage: ObjectStorage;
  fetch: Fetch;
  provider: string;
}) {
  return async (imageUrl: string, boundingBox: BoundingBox): Promise<Metered<string>> => {
    const bytes = await fetchBytes(deps.fetch, deps.provider, imageUrl, (u) =>
      deps.storage.read(u),
    );
    const size = readImageSize(bytes);
    if (!size) {
      throw new AIError(
        'AI_PROVIDER_REJECTED',
        'Formato de imagen no soportado (PNG, JPEG o WEBP)',
        {
          retryable: false,
        },
      );
    }
    const png = boxMaskPng(size.width, size.height, boundingBox);
    const key = createHash('sha256')
      .update(JSON.stringify([imageUrl, boundingBox]))
      .digest('hex');
    const value = await deps.storage.put(`masks/${key.slice(0, 24)}.png`, png, 'image/png');
    return { value, costUsd: 0 };
  };
}
