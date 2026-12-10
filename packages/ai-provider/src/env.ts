import { z } from 'zod';

import { AIError } from './errors';

export const DETECT_PROVIDERS = ['stub', 'ultralytics', 'grounding-dino'] as const;
export const EDIT_PROVIDERS = ['stub', 'flux'] as const;
export const STORAGE_DRIVERS = ['local', 'supabase', 'memory'] as const;
export const EXTRACT_PROVIDERS = ['stub', 'anthropic'] as const;
export const EMBED_PROVIDERS = ['stub', 'jina'] as const;
export type EmbedProviderName = (typeof EMBED_PROVIDERS)[number];
export type ExtractProviderName = (typeof EXTRACT_PROVIDERS)[number];

export type DetectProviderName = (typeof DETECT_PROVIDERS)[number];
export type EditProviderName = (typeof EDIT_PROVIDERS)[number];

const optional = z
  .string()
  .trim()
  .transform((v) => (v === '' ? undefined : v))
  .optional();
const int = (fallback: number, min = 0) =>
  z
    .string()
    .trim()
    .optional()
    .transform((v) => (v === undefined || v === '' ? fallback : Number(v)))
    .pipe(z.number().int().min(min));
const choice = <T extends readonly [string, ...string[]]>(values: T, fallback: T[number]) =>
  z
    .string()
    .trim()
    .optional()
    .transform((v) => (v === undefined || v === '' ? fallback : v.toLowerCase()))
    .pipe(z.enum(values));

/**
 * Toda la configuración de IA sale de variables de entorno. Nada de proveedores, modelos ni
 * claves en el código: cambiar a un proveedor real es cambiar AI_DETECT_PROVIDER / AI_EDIT_PROVIDER.
 */
export const aiEnvSchema = z.object({
  AI_DETECT_PROVIDER: choice(DETECT_PROVIDERS, 'stub'),
  AI_EDIT_PROVIDER: choice(EDIT_PROVIDERS, 'stub'),
  /** Latencia simulada del stub (ms) para ver los estados de carga de la UI. */
  AI_STUB_LATENCY_MS: int(2000),

  // Ultralytics VLM (detección zero-shot por texto).
  ULTRALYTICS_API_KEY: optional,
  ULTRALYTICS_API_URL: z.string().trim().default('https://api.ultralytics.com/v1'),
  ULTRALYTICS_VLM_MODEL: z.string().trim().default('vlm-4b'),
  /** USD por imagen (la VLM es gratuita por tiempo limitado según Ultralytics). */
  ULTRALYTICS_COST_USD: z.coerce.number().min(0).default(0),

  // Grounding DINO (servidor Roboflow Inference propio o dedicado).
  GROUNDING_DINO_URL: optional,
  GROUNDING_DINO_API_KEY: optional,
  GROUNDING_DINO_BOX_THRESHOLD: z.coerce.number().min(0).max(1).default(0.35),
  GROUNDING_DINO_TEXT_THRESHOLD: z.coerce.number().min(0).max(1).default(0.25),
  GROUNDING_DINO_COST_USD: z.coerce.number().min(0).default(0),

  // FLUX (Black Forest Labs): edición por máscara.
  BFL_API_KEY: optional,
  BFL_API_URL: z.string().trim().default('https://api.bfl.ai'),
  /** Ruta del modelo en la API de BFL. */
  BFL_EDIT_MODEL: z.string().trim().default('flux-3.1-image'),
  /** BFL cobra en créditos: 1 crédito = 0,01 USD. */
  BFL_USD_PER_CREDIT: z.coerce.number().min(0).default(0.01),
  BFL_POLL_INTERVAL_MS: int(1000, 1),
  BFL_TIMEOUT_MS: int(120_000, 1),

  // Cola + cache.
  REDIS_URL: optional,
  /**
   * Sin REDIS_URL las operaciones corren en el proceso (desarrollo). Con `true` (producción),
   * faltar Redis es un error tipado AI_QUEUE_UNAVAILABLE en cada llamada, no un crash.
   */
  AI_REQUIRE_QUEUE: z
    .string()
    .trim()
    .optional()
    .transform((v) => v === 'true' || v === '1'),
  AI_QUEUE_NAME: z.string().trim().default('ai-operations'),
  AI_QUEUE_ATTEMPTS: int(4, 1),
  AI_QUEUE_BACKOFF_MS: int(2000, 1),
  AI_QUEUE_CONCURRENCY: int(4, 1),
  /** Cuánto espera el cliente el resultado de un job. */
  AI_JOB_TIMEOUT_MS: int(180_000, 1),
  /** Cuánto espera para conectar con Redis antes de declarar la cola no disponible. */
  AI_QUEUE_CONNECT_TIMEOUT_MS: int(3000, 1),
  AI_CACHE_TTL_SECONDS: int(60 * 60 * 24 * 30, 1),

  // Almacenamiento de imágenes generadas (y del cache por variante).
  AI_STORAGE: choice(STORAGE_DRIVERS, 'local'),
  AI_STORAGE_DIR: z.string().trim().default('.ai-storage'),
  AI_STORAGE_BUCKET: z.string().trim().default('ai-generations'),
  SUPABASE_URL: optional,
  SUPABASE_SERVICE_ROLE_KEY: optional,

  // Extracción de catálogos (Prompt 08): texto de PDF → productos propuestos.
  AI_EXTRACT_PROVIDER: choice(EXTRACT_PROVIDERS, 'stub'),
  ANTHROPIC_API_KEY: optional,
  ANTHROPIC_BASE_URL: optional,
  ANTHROPIC_EXTRACT_MODEL: z.string().trim().default('claude-opus-5-5'),
  /** USD por millón de tokens (tarifa pública del modelo por defecto). */
  ANTHROPIC_INPUT_USD_PER_MTOK: z.coerce.number().min(0).default(4),
  ANTHROPIC_OUTPUT_USD_PER_MTOK: z.coerce.number().min(0).default(20),
  /** Páginas de texto por llamada al modelo. */
  AI_EXTRACT_PAGES_PER_CALL: int(6, 1),
  AI_EXTRACT_TIMEOUT_MS: int(180_000, 1),

  // Embeddings de imagen (Finder Match, Prompt 14): CLIP multimodal, 1024 dimensiones.
  AI_EMBED_PROVIDER: choice(EMBED_PROVIDERS, 'stub'),
  JINA_API_KEY: optional,
  JINA_API_URL: z.string().trim().default('https://api.jina.ai/v1/embeddings'),
  JINA_EMBED_MODEL: z.string().trim().default('jina-clip-v2'),
  /** USD por millón de tokens de la API de Jina (0 hasta configurar la tarifa del contrato). */
  JINA_USD_PER_MTOK: z.coerce.number().min(0).default(0),

  // Cola de importación de catálogos (BullMQ, la misma Redis).
  CATALOG_IMPORT_QUEUE_NAME: z.string().trim().default('catalog-import'),
  CATALOG_IMPORT_ATTEMPTS: int(3, 1),
  CATALOG_IMPORT_CONCURRENCY: int(2, 1),
  /** En producción: sin Redis, la subida falla con 503 en vez de procesar en el proceso web. */
  CATALOG_IMPORT_REQUIRE_QUEUE: z
    .string()
    .trim()
    .optional()
    .transform((v) => v === 'true' || v === '1'),
});

export type AIEnv = z.infer<typeof aiEnvSchema>;

export function readAIEnv(env: Record<string, string | undefined> = process.env): AIEnv {
  const parsed = aiEnvSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new AIError('AI_CONFIG_ERROR', `Configuración de IA inválida — ${issues}`, {
      retryable: false,
    });
  }
  return parsed.data;
}
