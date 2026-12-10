import type { AIEnv } from './env';
import type { Fetch } from './http';
import type { Logger } from './logger';
import { createAnthropicExtraction } from './providers/anthropic-extract';
import { createJinaEmbedding, createStubEmbedding } from './providers/embed';
import { createHeuristicExtraction } from './providers/extract-stub';
import { createFluxEdit } from './providers/flux';
import { createGroundingDinoDetection } from './providers/grounding-dino';
import { createStubBackends } from './providers/stub';
import { createUltralyticsDetection } from './providers/ultralytics';
import {
  createLocalStorage,
  createMemoryStorage,
  createSupabaseStorage,
  type ObjectStorage,
} from './storage';
import type { DetectionBackend, EditBackend, EmbeddingBackend, ExtractionBackend } from './types';

export interface ResolvedProviders {
  detection: DetectionBackend;
  edit: EditBackend;
  /** Qué se pidió por env y qué quedó activo (difieren si faltó la key → stub). */
  selection: {
    detect: { requested: string; active: string; fallback: boolean };
    edit: { requested: string; active: string; fallback: boolean };
  };
}

export function createStorage(env: AIEnv, http: Fetch = fetch): ObjectStorage {
  if (env.AI_STORAGE === 'memory') return createMemoryStorage();
  if (env.AI_STORAGE === 'supabase' && env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
    return createSupabaseStorage({
      url: env.SUPABASE_URL,
      serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
      bucket: env.AI_STORAGE_BUCKET,
      fetch: http,
    });
  }
  return createLocalStorage(env.AI_STORAGE_DIR);
}

/**
 * Elige los backends SOLO a partir del entorno. Si el proveedor pedido no tiene su key (o
 * URL), cae al stub automáticamente y lo deja en el log: nunca rompe por falta de credenciales.
 */
export function resolveProviders(
  env: AIEnv,
  deps: {
    storage: ObjectStorage;
    logger: Logger;
    fetch?: Fetch;
    wait?: (ms: number) => Promise<void>;
  },
): ResolvedProviders {
  const http = deps.fetch ?? fetch;
  const stub = createStubBackends({
    storage: deps.storage,
    latencyMs: env.AI_STUB_LATENCY_MS,
    ...(deps.wait ? { wait: deps.wait } : {}),
  });

  let detection: DetectionBackend = stub.detection;
  let detectMissing: string | null = null;
  if (env.AI_DETECT_PROVIDER === 'ultralytics') {
    if (env.ULTRALYTICS_API_KEY) {
      detection = createUltralyticsDetection({
        apiKey: env.ULTRALYTICS_API_KEY,
        apiUrl: env.ULTRALYTICS_API_URL,
        model: env.ULTRALYTICS_VLM_MODEL,
        costUsd: env.ULTRALYTICS_COST_USD,
        storage: deps.storage,
        fetch: http,
      });
    } else detectMissing = 'ULTRALYTICS_API_KEY';
  } else if (env.AI_DETECT_PROVIDER === 'grounding-dino') {
    if (env.GROUNDING_DINO_URL && env.GROUNDING_DINO_API_KEY) {
      detection = createGroundingDinoDetection({
        url: env.GROUNDING_DINO_URL,
        apiKey: env.GROUNDING_DINO_API_KEY,
        boxThreshold: env.GROUNDING_DINO_BOX_THRESHOLD,
        textThreshold: env.GROUNDING_DINO_TEXT_THRESHOLD,
        costUsd: env.GROUNDING_DINO_COST_USD,
        storage: deps.storage,
        fetch: http,
      });
    } else detectMissing = 'GROUNDING_DINO_URL / GROUNDING_DINO_API_KEY';
  }

  let edit: EditBackend = stub.edit;
  let editMissing: string | null = null;
  if (env.AI_EDIT_PROVIDER === 'flux') {
    if (env.BFL_API_KEY) {
      edit = createFluxEdit({
        apiKey: env.BFL_API_KEY,
        apiUrl: env.BFL_API_URL,
        model: env.BFL_EDIT_MODEL,
        usdPerCredit: env.BFL_USD_PER_CREDIT,
        pollIntervalMs: env.BFL_POLL_INTERVAL_MS,
        timeoutMs: env.BFL_TIMEOUT_MS,
        storage: deps.storage,
        fetch: http,
        ...(deps.wait ? { wait: deps.wait } : {}),
      });
    } else editMissing = 'BFL_API_KEY';
  }

  for (const [kind, requested, missing] of [
    ['detect', env.AI_DETECT_PROVIDER, detectMissing],
    ['edit', env.AI_EDIT_PROVIDER, editMissing],
  ] as const) {
    if (missing) {
      deps.logger.log('warn', 'ai.provider.fallback_to_stub', { kind, requested, missing });
    }
  }
  deps.logger.log('info', 'ai.provider.selected', {
    detect: detection.name,
    edit: edit.name,
  });

  return {
    detection,
    edit,
    selection: {
      detect: {
        requested: env.AI_DETECT_PROVIDER,
        active: detection.name,
        fallback: detectMissing !== null,
      },
      edit: { requested: env.AI_EDIT_PROVIDER, active: edit.name, fallback: editMissing !== null },
    },
  };
}

export interface ResolvedExtraction {
  backend: ExtractionBackend;
  selection: { requested: string; active: string; fallback: boolean };
}

/**
 * Extractor de catálogos según el entorno. Sin ANTHROPIC_API_KEY cae al extractor heurístico
 * (determinista, sin red) y lo deja en el log.
 */
export function resolveExtraction(
  env: AIEnv,
  deps: { logger: Logger; fetch?: Fetch },
): ResolvedExtraction {
  let backend: ExtractionBackend = createHeuristicExtraction();
  let missing: string | null = null;
  if (env.AI_EXTRACT_PROVIDER === 'anthropic') {
    if (env.ANTHROPIC_API_KEY) {
      backend = createAnthropicExtraction({
        apiKey: env.ANTHROPIC_API_KEY,
        ...(env.ANTHROPIC_BASE_URL ? { baseURL: env.ANTHROPIC_BASE_URL } : {}),
        model: env.ANTHROPIC_EXTRACT_MODEL,
        inputUsdPerMTok: env.ANTHROPIC_INPUT_USD_PER_MTOK,
        outputUsdPerMTok: env.ANTHROPIC_OUTPUT_USD_PER_MTOK,
        pagesPerCall: env.AI_EXTRACT_PAGES_PER_CALL,
        timeoutMs: env.AI_EXTRACT_TIMEOUT_MS,
        ...(deps.fetch ? { fetch: deps.fetch } : {}),
      });
    } else missing = 'ANTHROPIC_API_KEY';
  }
  if (missing) {
    deps.logger.log('warn', 'ai.provider.fallback_to_stub', {
      kind: 'extract',
      requested: env.AI_EXTRACT_PROVIDER,
      missing,
    });
  }
  deps.logger.log('info', 'ai.extract.selected', { extract: backend.name });
  return {
    backend,
    selection: {
      requested: env.AI_EXTRACT_PROVIDER,
      active: backend.name,
      fallback: missing !== null,
    },
  };
}

export interface ResolvedEmbedding {
  backend: EmbeddingBackend;
  selection: { requested: string; active: string; fallback: boolean };
}

/**
 * Embeddings de imagen según el entorno. Sin JINA_API_KEY cae al stub (vectores deterministas
 * sin significado visual) y lo deja en el log: nunca rompe por falta de credenciales.
 */
export function resolveEmbedding(
  env: AIEnv,
  deps: { logger: Logger; fetch?: Fetch },
): ResolvedEmbedding {
  let backend: EmbeddingBackend = createStubEmbedding();
  let missing: string | null = null;
  if (env.AI_EMBED_PROVIDER === 'jina') {
    if (env.JINA_API_KEY) {
      backend = createJinaEmbedding({
        apiKey: env.JINA_API_KEY,
        apiUrl: env.JINA_API_URL,
        model: env.JINA_EMBED_MODEL,
        usdPerMTok: env.JINA_USD_PER_MTOK,
        ...(deps.fetch ? { fetch: deps.fetch } : {}),
      });
    } else missing = 'JINA_API_KEY';
  }
  if (missing) {
    deps.logger.log('warn', 'ai.provider.fallback_to_stub', {
      kind: 'embed',
      requested: env.AI_EMBED_PROVIDER,
      missing,
    });
  }
  deps.logger.log('info', 'ai.embed.selected', { embed: backend.name, model: backend.model });
  return {
    backend,
    selection: {
      requested: env.AI_EMBED_PROVIDER,
      active: backend.name,
      fallback: missing !== null,
    },
  };
}
