import { describe, expect, it } from 'vitest';

import { AIError } from '../errors';
import { readAIEnv } from '../env';
import { createMemoryLogger, silentLogger } from '../logger';
import { resolveExtraction } from '../select';
import { createAnthropicExtraction, EXTRACTION_OUTPUT_SCHEMA } from './anthropic-extract';
import { extractHeuristically } from './extract-stub';

const SHEET = [
  {
    page: 1,
    text: [
      'Northbeam Seating — Spec Sheet 2026',
      'Arc Task Chair',
      'SKU: NB-TS-900',
      'Category: Task seating',
      'List Price: $1,249.00',
      'Dimensions: W 27 x D 26 x H 38-43 in',
      'Materials: Frame: aluminum; Seat: mesh',
      'Certifications: ANSI/BIFMA X5.1-2017, LEVEL 2',
      'Arc Stool',
      'Model No.: NB-ST-120',
      'Price: $899',
    ].join('\n'),
  },
  {
    page: 2,
    text: ['Ledger Desk', 'Código: NB-DK-300', 'Categoría: Escritorio', 'Precio: 2.150,00 €'].join(
      '\n',
    ),
  },
];

describe('extractor heurístico (stub determinista)', () => {
  it('separa productos por SKU, con página, título y textos literales', () => {
    const out = extractHeuristically(SHEET);
    expect(out.map((p) => [p.sku, p.name, p.page])).toEqual([
      ['NB-TS-900', 'Arc Task Chair', 1],
      ['NB-ST-120', 'Arc Stool', 1],
      ['NB-DK-300', 'Ledger Desk', 2],
    ]);
    expect(out[0]?.price).toBe('$1,249.00');
    expect(out[0]?.dimensions).toBe('W 27 x D 26 x H 38-43 in');
    expect(out[0]?.certifications).toEqual(['ANSI/BIFMA X5.1-2017', 'LEVEL 2']);
    expect(out[0]?.excerpt).toContain('SKU: NB-TS-900');
    expect(out[1]?.category).toBeNull(); // no estaba escrito: queda pendiente
    expect(out[2]?.category).toBe('Escritorio');
    expect(out[2]?.price).toBe('2.150,00 €');
  });

  it('sin líneas de SKU no inventa productos', () => {
    expect(extractHeuristically([{ page: 1, text: 'Catálogo 2026\nPrice: $10' }])).toEqual([]);
  });
});

/** Respuesta de la Messages API simulada. */
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const message = (text: string, stop = 'end_turn') => ({
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  model: 'claude-opus-5-5',
  content: [{ type: 'text', text }],
  stop_reason: stop,
  stop_sequence: null,
  usage: { input_tokens: 1_000_000, output_tokens: 100_000 },
});

const product = (page: number, sku: string) => ({
  page,
  sku,
  name: `Product ${sku}`,
  category: 'Task seating',
  type: null,
  collection: null,
  price: '$100',
  currency: null,
  dimensions: null,
  materials: null,
  certifications: ['BIFMA X5.1'],
  leadTime: null,
  warranty: null,
  countryOfOrigin: null,
  weightCapacity: null,
  excerpt: null,
});

function fakeFetch(responses: (() => Response)[]) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const fn = (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      body: JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<
        string,
        unknown
      >,
    });
    const next = responses.shift();
    return Promise.resolve(next ? next() : reply({ error: 'no more' }, 500));
  };
  return { fn, calls };
}

const backend = (f: ReturnType<typeof fakeFetch>['fn'], pagesPerCall = 6) =>
  createAnthropicExtraction({
    apiKey: 'test-key',
    model: 'claude-opus-5-5',
    inputUsdPerMTok: 4,
    outputUsdPerMTok: 20,
    pagesPerCall,
    timeoutMs: 5000,
    fetch: f,
    maxRetries: 0,
  });

describe('extractor con Claude (salidas estructuradas)', () => {
  it('pide JSON con el esquema, valida la respuesta y calcula el costo por tokens', async () => {
    const f = fakeFetch([
      () => reply(message(JSON.stringify({ products: [product(1, 'A-1'), product(9, 'X')] }))),
    ]);
    const out = await backend(f.fn).extractCatalog({
      pages: SHEET,
      hints: { categories: ['task_seating'], currency: 'USD' },
    });
    // La página 9 no se envió: ese producto se descarta.
    expect(out.value.map((p) => p.sku)).toEqual(['A-1']);
    expect(out.costUsd).toBeCloseTo(4 + 2); // 1M entrada × $4 + 0,1M salida × $20
    const call = f.calls[0];
    expect(call?.url).toMatch(/\/v1\/messages/);
    expect(call?.body.fallbacks).toBe('default');
    expect(call?.body.model).toBe('claude-opus-5-5');
    expect(call?.body.output_config).toEqual({
      format: { type: 'json_schema', schema: EXTRACTION_OUTPUT_SCHEMA },
    });
    expect(call?.body.tool_choice).toBeUndefined();
    expect(JSON.stringify(call?.body.messages)).toContain('<page n=\\"2\\">');
  });

  it('manda las páginas por tandas', async () => {
    const f = fakeFetch([
      () => reply(message('{"products":[]}')),
      () => reply(message('{"products":[]}')),
    ]);
    await backend(f.fn, 1).extractCatalog({
      pages: SHEET,
      hints: { categories: [], currency: 'USD' },
    });
    expect(f.calls).toHaveLength(2);
  });

  it('clasifica los errores: 401 no se reintenta, 429 sí, JSON roto es error del proveedor', async () => {
    const input = { pages: SHEET, hints: { categories: [], currency: 'USD' } };
    const e401 = await backend(
      fakeFetch([() => reply({ type: 'error', error: { type: 'authentication_error' } }, 401)]).fn,
    )
      .extractCatalog(input)
      .catch((e: unknown) => e);
    expect(e401).toBeInstanceOf(AIError);
    expect((e401 as AIError).code).toBe('AI_PROVIDER_REJECTED');
    expect((e401 as AIError).retryable).toBe(false);

    const e429 = await backend(
      fakeFetch([() => reply({ type: 'error', error: { type: 'rate_limit_error' } }, 429)]).fn,
    )
      .extractCatalog(input)
      .catch((e: unknown) => e);
    expect((e429 as AIError).retryable).toBe(true);

    const bad = await backend(fakeFetch([() => reply(message('no es json'))]).fn)
      .extractCatalog(input)
      .catch((e: unknown) => e);
    expect((bad as AIError).code).toBe('AI_PROVIDER_ERROR');

    const refusal = await backend(fakeFetch([() => reply(message('', 'refusal'))]).fn)
      .extractCatalog(input)
      .catch((e: unknown) => e);
    expect((refusal as AIError).code).toBe('AI_PROVIDER_REJECTED');
  });
});

describe('selección del extractor por entorno', () => {
  it('sin key cae al heurístico y lo avisa', () => {
    const logger = createMemoryLogger();
    const r = resolveExtraction(readAIEnv({ AI_EXTRACT_PROVIDER: 'anthropic' }), { logger });
    expect(r.backend.name).toBe('heuristic');
    expect(r.selection.fallback).toBe(true);
    expect(logger.events.some((e) => e.event === 'ai.provider.fallback_to_stub')).toBe(true);
  });

  it('con key usa Claude con el modelo configurado', () => {
    const r = resolveExtraction(
      readAIEnv({ AI_EXTRACT_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'k' }),
      { logger: silentLogger },
    );
    expect(r.backend.name).toBe('anthropic:claude-opus-5-5');
  });
});
