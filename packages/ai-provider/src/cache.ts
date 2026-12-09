import { createHash } from 'node:crypto';

import type { Redis } from 'ioredis';

/**
 * Cache por variante: `variant:{productId}:{variantHash}` → URL del render en el storage.
 * Redis guarda la referencia; los bytes viven en el storage (Supabase/disco). Se consulta
 * ANTES de llamar a la IA: un acierto devuelve el render existente con costo 0.
 */
export interface VariantCache {
  readonly driver: string;
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}

export const variantCacheKey = (productId: string, variantHash: string) =>
  `variant:${productId}:${variantHash}`;

/** JSON canónico (claves ordenadas): el mismo input siempre da el mismo hash. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, canonical(v)]),
    );
  }
  return value;
}

/** sha256 de todo lo que determina el render (foto, máscara, producto, variante, prompt). */
export function computeVariantHash(inputs: Record<string, unknown>): string {
  return createHash('sha256')
    .update(JSON.stringify(canonical(inputs)))
    .digest('hex');
}

export function createMemoryCache(): VariantCache & { entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return {
    driver: 'memory',
    entries,
    get: (key) => Promise.resolve(entries.get(key) ?? null),
    set: (key, value) => {
      entries.set(key, value);
      return Promise.resolve();
    },
  };
}

export function createRedisCache(redis: Redis, ttlSeconds: number): VariantCache {
  return {
    driver: 'redis',
    get: (key) => redis.get(key),
    async set(key, value) {
      await redis.set(key, value, 'EX', ttlSeconds);
    },
  };
}
