import Anthropic from '@anthropic-ai/sdk';
import { rawProductSchema, type RawProduct } from '@gocattalog/domain';
import { z } from 'zod';

import { AIError, errorMessage } from '../errors';
import type { Fetch } from '../http';
import type { ExtractionBackend, ExtractionInput, PdfPageText } from '../types';

/**
 * Extracción de catálogos con Claude (Messages API, salidas estructuradas). El modelo solo
 * copia textos de la página (nada se mapea ni se inventa aquí): las categorías,
 * certificaciones y precios los normaliza @gocattalog/catalog-import con reglas fijas.
 */

const PROVIDER = 'anthropic';

const nullableString = { anyOf: [{ type: 'string' }, { type: 'null' }] } as const;
const TEXT_FIELDS = [
  'sku',
  'name',
  'category',
  'type',
  'collection',
  'price',
  'currency',
  'dimensions',
  'materials',
  'leadTime',
  'warranty',
  'countryOfOrigin',
  'weightCapacity',
  'excerpt',
] as const;

/** JSON Schema de la salida (structured outputs: sin restricciones de longitud). */
export const EXTRACTION_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['products'],
  properties: {
    products: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['page', 'certifications', ...TEXT_FIELDS],
        properties: {
          page: { type: 'integer' },
          certifications: { type: 'array', items: { type: 'string' } },
          ...Object.fromEntries(TEXT_FIELDS.map((f) => [f, nullableString])),
        },
      },
    },
  },
} as const;

const SYSTEM = `You extract furniture products from the text of a manufacturer's catalog or spec sheet.
Return one entry per distinct product (one SKU or model). Copy every value verbatim from the text: do not translate, convert units, normalize, or guess. Use null for anything the text does not state.
- page: the page number (from the <page n="…"> tag) where the product's SKU or name appears.
- price: the list price exactly as written, including the currency symbol.
- certifications: each certification or standard named for the product (e.g. "ANSI/BIFMA X5.1", "LEVEL 2", "GREENGUARD Gold"), as written.
- excerpt: the lines of text the product was read from (at most a few lines).
If the text contains no products, return an empty list.`;

const outputSchema = z.object({ products: z.array(z.unknown()) });

/** Máximo de caracteres por campo (los de rawProductSchema). */
const MAX_LEN: Record<string, number> = {
  sku: 64,
  name: 200,
  price: 60,
  currency: 10,
  dimensions: 300,
  materials: 500,
  excerpt: 2000,
};

/** Recorta y valida cada producto; el que no valida o cita una página ajena se descarta. */
function toRawProducts(products: unknown[], pages: ReadonlySet<number>): RawProduct[] {
  const out: RawProduct[] = [];
  for (const p of products) {
    if (typeof p !== 'object' || p === null) continue;
    const r = p as Record<string, unknown>;
    const clipped = Object.fromEntries(
      Object.entries(r).map(([k, v]) => {
        if (typeof v === 'string') {
          return [k, v.slice(0, MAX_LEN[k] ?? 120)];
        }
        if (k === 'certifications' && Array.isArray(v)) {
          return [
            k,
            v
              .filter((c): c is string => typeof c === 'string')
              .slice(0, 20)
              .map((c) => c.slice(0, 160)),
          ];
        }
        return [k, v];
      }),
    );
    const parsed = rawProductSchema.safeParse(clipped);
    if (parsed.success && pages.has(parsed.data.page)) out.push(parsed.data);
  }
  return out;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

const pagesPrompt = (pages: readonly PdfPageText[], input: ExtractionInput) =>
  [
    `Catalog currency (if a price has no symbol): ${input.hints.currency}.`,
    ...pages.map((p) => `<page n="${String(p.page)}">\n${p.text}\n</page>`),
  ].join('\n\n');

/** Clasifica los errores del SDK como el resto de la capa: 408/429/5xx/red se reintentan. */
function classify(error: unknown): AIError {
  if (error instanceof AIError) return error;
  if (error instanceof Anthropic.APIUserAbortError) {
    return new AIError('AI_TIMEOUT', `${PROVIDER}: extracción cancelada por tiempo`, {
      retryable: true,
      cause: error,
    });
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new AIError('AI_PROVIDER_ERROR', `${PROVIDER}: error de red (${error.message})`, {
      cause: error,
      details: { provider: PROVIDER },
    });
  }
  if (error instanceof Anthropic.APIError) {
    const status: number = typeof error.status === 'number' ? error.status : 0;
    const retryable = status === 408 || status === 429 || status >= 500;
    return new AIError(
      retryable ? 'AI_PROVIDER_ERROR' : 'AI_PROVIDER_REJECTED',
      `${PROVIDER}: HTTP ${String(status)} ${error.message.slice(0, 300)}`,
      { retryable, cause: error, details: { provider: PROVIDER, status } },
    );
  }
  return new AIError('AI_PROVIDER_ERROR', `${PROVIDER}: ${errorMessage(error)}`, {
    cause: error,
  });
}

export function createAnthropicExtraction(options: {
  apiKey: string;
  baseURL?: string;
  model: string;
  inputUsdPerMTok: number;
  outputUsdPerMTok: number;
  pagesPerCall: number;
  timeoutMs: number;
  fetch?: Fetch;
  /** Reintentos del SDK por llamada (la cola reintenta además el job completo). */
  maxRetries?: number;
}): ExtractionBackend {
  const client = new Anthropic({
    apiKey: options.apiKey,
    ...(options.baseURL ? { baseURL: options.baseURL } : {}),
    ...(options.fetch ? { fetch: options.fetch } : {}),
    timeout: options.timeoutMs,
    maxRetries: options.maxRetries ?? 2,
  });

  return {
    name: `anthropic:${options.model}`,
    async extractCatalog(input, signal) {
      const products: RawProduct[] = [];
      let costUsd = 0;
      for (const pages of chunk(input.pages, options.pagesPerCall)) {
        let response: Anthropic.Beta.BetaMessage;
        try {
          response = await client.beta.messages.create(
            {
              model: options.model,
              max_tokens: 16000,
              // Si un clasificador de seguridad rechaza el pedido, el servidor lo reintenta
              // con el modelo de respaldo que corresponda (en vez de terminar en "refusal").
              betas: ['server-side-fallback-2026-07-01'],
              fallbacks: 'default',
              system: SYSTEM,
              messages: [{ role: 'user', content: pagesPrompt(pages, input) }],
              output_config: {
                format: { type: 'json_schema', schema: EXTRACTION_OUTPUT_SCHEMA },
              },
            },
            signal ? { signal } : undefined,
          );
        } catch (error) {
          throw classify(error);
        }
        const usage = response.usage;
        costUsd +=
          (usage.input_tokens * options.inputUsdPerMTok +
            usage.output_tokens * options.outputUsdPerMTok) /
          1_000_000;

        if (response.stop_reason === 'refusal') {
          throw new AIError('AI_PROVIDER_REJECTED', `${PROVIDER}: el modelo rechazó el pedido`, {
            retryable: false,
            details: { provider: PROVIDER, category: response.stop_details?.category ?? null },
          });
        }
        if (response.stop_reason === 'max_tokens') {
          throw new AIError(
            'AI_PROVIDER_REJECTED',
            `${PROVIDER}: la respuesta no cupo en max_tokens; bajar AI_EXTRACT_PAGES_PER_CALL`,
            { retryable: false, details: { provider: PROVIDER } },
          );
        }
        const text = response.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
        let json: unknown;
        try {
          json = JSON.parse(text);
        } catch (error) {
          throw new AIError('AI_PROVIDER_ERROR', `${PROVIDER}: respuesta no es JSON`, {
            cause: error,
          });
        }
        const parsed = outputSchema.safeParse(json);
        if (!parsed.success) {
          throw new AIError('AI_PROVIDER_ERROR', `${PROVIDER}: respuesta fuera del esquema`, {
            details: { provider: PROVIDER },
          });
        }
        products.push(...toRawProducts(parsed.data.products, new Set(pages.map((p) => p.page))));
      }
      return { value: products, costUsd };
    },
  };
}
