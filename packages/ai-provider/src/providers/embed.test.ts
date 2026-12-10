import { cosineSimilarity, IMAGE_EMBEDDING_DIMENSIONS } from '@gocattalog/domain';
import { describe, expect, it, vi } from 'vitest';

import { readAIEnv } from '../env';
import { createMemoryLogger } from '../logger';
import { resolveEmbedding } from '../select';
import { createJinaEmbedding, createStubEmbedding } from './embed';

describe('createStubEmbedding', () => {
  it('bytes iguales → mismo vector; variantes de la misma carpeta → casi iguales', async () => {
    const stub = createStubEmbedding();
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const a = await stub.embedImage({ bytes, mimeType: 'image/jpeg' });
    const b = await stub.embedImage({ bytes, mimeType: 'image/jpeg' });
    expect(a.value).toEqual(b.value);
    expect(a.value).toHaveLength(IMAGE_EMBEDDING_DIMENSIONS);
    const v1 = await stub.embedImage({ url: 'https://x.example.com/sku-1/variant-1.jpg' });
    const v2 = await stub.embedImage({ url: 'https://x.example.com/sku-1/variant-2.jpg' });
    expect(cosineSimilarity(v1.value, v2.value)).toBeGreaterThan(0.97);
  });
});

describe('createJinaEmbedding', () => {
  const vector = Array.from({ length: IMAGE_EMBEDDING_DIMENSIONS }, (_, i) => (i === 0 ? 1 : 0));
  it('envía la imagen en base64 y calcula el costo por tokens', async () => {
    const http = vi.fn(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({ data: [{ embedding: vector }], usage: { total_tokens: 1000 } }),
        ),
      ),
    );
    const jina = createJinaEmbedding({
      apiKey: 'k',
      apiUrl: 'https://jina.test/v1/embeddings',
      model: 'jina-clip-v2',
      usdPerMTok: 0.05,
      fetch: http,
    });
    const r = await jina.embedImage({ bytes: new Uint8Array([255, 216]), mimeType: 'image/jpeg' });
    expect(r.value).toEqual(vector);
    expect(r.costUsd).toBeCloseTo(0.00005, 8);
    const [, init] = http.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toMatchObject({
      model: 'jina-clip-v2',
      dimensions: IMAGE_EMBEDDING_DIMENSIONS,
      input: [{ image: '/9g=' }],
    });
  });
  it('dimensiones incorrectas → error no reintentable', async () => {
    const http = () =>
      Promise.resolve(new Response(JSON.stringify({ data: [{ embedding: [1, 2] }] })));
    const jina = createJinaEmbedding({
      apiKey: 'k',
      apiUrl: 'https://jina.test',
      model: 'm',
      usdPerMTok: 0,
      fetch: http,
    });
    await expect(jina.embedImage({ url: 'https://x/y.jpg' })).rejects.toMatchObject({
      code: 'AI_PROVIDER_ERROR',
      retryable: false,
    });
  });
});

describe('resolveEmbedding', () => {
  it('sin JINA_API_KEY cae al stub y lo registra', () => {
    const logger = createMemoryLogger();
    const r = resolveEmbedding(readAIEnv({ AI_EMBED_PROVIDER: 'jina' }), { logger });
    expect(r.selection).toEqual({ requested: 'jina', active: 'stub', fallback: true });
    const r2 = resolveEmbedding(readAIEnv({ AI_EMBED_PROVIDER: 'jina', JINA_API_KEY: 'k' }), {
      logger,
    });
    expect(r2.backend.name).toBe('jina');
  });
});
