import { describe, expect, it } from 'vitest';

import { computeVariantHash, createMemoryCache, variantCacheKey, type VariantCache } from './cache';
import { createMemoryCostRecorder } from './cost';
import { executeOperation } from './executor';
import { silentLogger } from './logger';
import type { AIJobData, DetectionBackend, EditBackend } from './types';
import { SCOPE } from './testing';

/** Backends espía: registran cada llamada en el mismo diario que el cache. */
function harness() {
  const journal: string[] = [];
  const inner = createMemoryCache();
  const cache: VariantCache = {
    driver: 'spy',
    async get(key) {
      journal.push(`cache.get ${key}`);
      return inner.get(key);
    },
    async set(key, value) {
      journal.push(`cache.set ${key}`);
      return inner.set(key, value);
    },
  };
  let renders = 0;
  const edit: EditBackend = {
    name: 'spy-edit',
    replaceObject: () => {
      journal.push('provider.replaceObject');
      renders++;
      return Promise.resolve({ value: `memory://render-${String(renders)}.png`, costUsd: 0.04 });
    },
    chatEdit: () => {
      journal.push('provider.chatEdit');
      return Promise.resolve({ value: 'memory://chat.png', costUsd: 0.04 });
    },
  };
  const detection: DetectionBackend = {
    name: 'spy-detect',
    detectObjects: () => {
      journal.push('provider.detectObjects');
      return Promise.resolve({ value: [], costUsd: 0.002 });
    },
    segmentObject: () => Promise.resolve({ value: 'memory://mask.png', costUsd: 0 }),
  };
  const recorder = createMemoryCostRecorder();
  const deps = { detection, edit, cache, recorder, logger: silentLogger };
  return { journal, inner, recorder, deps };
}

const replace = (variant: Record<string, string>): AIJobData => ({
  operation: 'replace_object',
  scope: SCOPE,
  args: {
    imageUrl: 'https://img.example.com/room.jpg',
    maskUrl: 'memory://mask.png',
    productImageUrl: 'https://img.example.com/chair.png',
    options: { productId: 'prod-1', variant },
  },
});

describe('cache por variante', () => {
  it('se consulta ANTES de llamar a la IA; un acierto no llama al proveedor y cuesta 0', async () => {
    const { journal, recorder, deps } = harness();

    const first = await executeOperation(replace({ finish: 'oak', fabric: 'grey' }), deps);
    // Misma variante con las claves en otro orden: mismo hash.
    const second = await executeOperation(replace({ fabric: 'grey', finish: 'oak' }), deps);

    const hash = computeVariantHash({
      operation: 'replace_object',
      imageUrl: 'https://img.example.com/room.jpg',
      maskUrl: 'memory://mask.png',
      productImageUrl: 'https://img.example.com/chair.png',
      variant: { finish: 'oak', fabric: 'grey' },
      prompt: '',
    });
    const key = variantCacheKey('prod-1', hash);
    expect(key).toMatch(/^variant:prod-1:[0-9a-f]{64}$/);
    expect(journal).toEqual([
      `cache.get ${key}`, // 1ª: miss…
      'provider.replaceObject', // …se genera…
      `cache.set ${key}`, // …y se guarda.
      `cache.get ${key}`, // 2ª: hit → NO hay llamada al proveedor.
    ]);
    expect(first).toEqual({
      value: 'memory://render-1.png',
      provider: 'spy-edit',
      costUsd: 0.04,
      cached: false,
    });
    expect(second).toEqual({
      value: 'memory://render-1.png',
      provider: 'spy-edit',
      costUsd: 0,
      cached: true,
    });
    expect(recorder.entries.map((e) => [e.costUsd, e.cached, e.productId, e.variantHash])).toEqual([
      [0.04, false, 'prod-1', hash],
      [0, true, 'prod-1', hash],
    ]);
  });

  it('cada regeneración (seed) es otra clave: no devuelve el render cacheado', async () => {
    const { journal, deps } = harness();
    const job = (seed?: number): AIJobData => {
      const base = replace({ finish: 'oak' });
      if (base.operation !== 'replace_object') throw new Error('tipo');
      return { ...base, args: { ...base.args, options: { ...base.args.options, seed } } };
    };
    await executeOperation(job(), deps);
    await executeOperation(job(1), deps);
    await executeOperation(job(1), deps); // misma regeneración repetida: sí es cache
    expect(journal.filter((j) => j === 'provider.replaceObject')).toHaveLength(2);
  });

  it('otra variante del mismo producto es otra clave (se genera)', async () => {
    const { journal, deps } = harness();
    await executeOperation(replace({ finish: 'oak' }), deps);
    await executeOperation(replace({ finish: 'walnut' }), deps);
    expect(journal.filter((j) => j === 'provider.replaceObject')).toHaveLength(2);
  });

  it('chatEdit sobre un producto se cachea; sin producto no', async () => {
    const { journal, deps } = harness();
    const chat = (productId?: string): AIJobData => ({
      operation: 'chat_edit',
      scope: SCOPE,
      args: {
        imageUrl: 'memory://render-1.png',
        instruction: 'warmer light',
        ...(productId ? { context: { productId } } : {}),
      },
    });
    await executeOperation(chat('prod-1'), deps);
    await executeOperation(chat('prod-1'), deps);
    await executeOperation(chat(), deps);
    await executeOperation(chat(), deps);
    expect(journal.filter((j) => j === 'provider.chatEdit')).toHaveLength(3);
  });

  it('detectar no usa el cache de variantes', async () => {
    const { journal, deps } = harness();
    await executeOperation(
      { operation: 'detect_objects', scope: SCOPE, args: { imageUrl: 'x', labels: ['sofa'] } },
      deps,
    );
    expect(journal).toEqual(['provider.detectObjects']);
  });

  it('un fallo del proveedor se registra (costo 0, failed), no se cachea y se relanza', async () => {
    const { deps, inner, recorder } = harness();
    deps.edit.replaceObject = () => Promise.reject(new Error('boom'));
    await expect(
      executeOperation(replace({ finish: 'oak' }), deps, { jobId: 'j1' }),
    ).rejects.toThrow('boom');
    expect(inner.entries.size).toBe(0);
    expect(recorder.entries).toMatchObject([
      { status: 'failed', costUsd: 0, cached: false, error: 'boom', jobId: 'j1' },
    ]);
  });
});
