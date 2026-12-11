import { computeVariantHash, variantCacheKey, type VariantCache } from './cache';
import type { CostRecorder } from './cost';
import { errorMessage } from './errors';
import type { Logger } from './logger';
import type { AIJobData, AIJobResult, DetectionBackend, EditBackend, Metered } from './types';

export interface ExecutorDeps {
  detection: DetectionBackend;
  edit: EditBackend;
  cache: VariantCache;
  recorder: CostRecorder;
  logger: Logger;
  now?: () => number;
}

interface CacheTarget {
  productId: string;
  variantHash: string;
  key: string;
}

/** Solo los renders de un producto se cachean por variante (detectar/segmentar no). */
function cacheTarget(job: AIJobData): CacheTarget | null {
  if (job.operation === 'replace_object') {
    const { imageUrl, maskUrl, productImageUrl, options } = job.args;
    const variantHash = computeVariantHash({
      operation: job.operation,
      imageUrl,
      maskUrl,
      productImageUrl,
      variant: options.variant ?? {},
      prompt: options.prompt ?? '',
      // Solo si viene: las claves de cache sin semilla no cambian.
      ...(options.seed !== undefined ? { seed: options.seed } : {}),
    });
    return {
      productId: options.productId,
      variantHash,
      key: variantCacheKey(options.productId, variantHash),
    };
  }
  const productId = job.operation === 'chat_edit' ? job.args.context?.productId : undefined;
  if (job.operation === 'chat_edit' && productId) {
    const { imageUrl, instruction } = job.args;
    const context = job.args.context ?? {};
    const variantHash = computeVariantHash({
      operation: job.operation,
      imageUrl,
      instruction,
      variant: context.variant ?? {},
      maskUrl: context.maskUrl ?? '',
      history: context.history ?? [],
    });
    return { productId, variantHash, key: variantCacheKey(productId, variantHash) };
  }
  return null;
}

function call(
  job: AIJobData,
  deps: ExecutorDeps,
): { provider: string; run: () => Promise<Metered<unknown>> } {
  switch (job.operation) {
    case 'detect_objects':
      return {
        provider: deps.detection.name,
        run: () => deps.detection.detectObjects(job.args.imageUrl, job.args.labels),
      };
    case 'segment_object':
      return {
        provider: deps.detection.name,
        run: () => deps.detection.segmentObject(job.args.imageUrl, job.args.boundingBox),
      };
    case 'replace_object':
      return {
        provider: deps.edit.name,
        run: () =>
          deps.edit.replaceObject(
            job.args.imageUrl,
            job.args.maskUrl,
            job.args.productImageUrl,
            job.args.options,
          ),
      };
    case 'chat_edit':
      return {
        provider: deps.edit.name,
        run: () => deps.edit.chatEdit(job.args.imageUrl, job.args.instruction, job.args.context),
      };
  }
}

/**
 * Ejecuta UNA operación de IA: cache → proveedor → cache set → registro de costo.
 * 1) Si hay render cacheado para la variante, se devuelve SIN llamar a la IA (costo 0, cached).
 * 2) Si no, se llama al proveedor; el resultado se guarda en cache y se registra su costo.
 * 3) Si el proveedor falla, se registra el intento fallido (costo 0) y se relanza el error
 *    para que la cola decida: reintento con backoff o dead-letter.
 */
export async function executeOperation(
  job: AIJobData,
  deps: ExecutorDeps,
  meta: { jobId?: string; attempt?: number } = {},
): Promise<AIJobResult> {
  const now = deps.now ?? Date.now;
  const started = now();
  const target = cacheTarget(job);
  const { provider, run } = call(job, deps);
  const base = {
    scope: job.scope,
    operation: job.operation,
    productId: target?.productId ?? null,
    variantHash: target?.variantHash ?? null,
    jobId: meta.jobId ?? null,
  };
  const logFields = {
    operation: job.operation,
    provider,
    jobId: meta.jobId,
    attempt: meta.attempt,
    tenantId: job.scope.tenantId,
    cacheKey: target?.key,
  };

  if (target) {
    const hit = await deps.cache.get(target.key);
    if (hit) {
      await deps.recorder.record({
        ...base,
        provider,
        costUsd: 0,
        cached: true,
        status: 'succeeded',
      });
      deps.logger.log('info', 'ai.operation.cache_hit', { ...logFields, ms: now() - started });
      return { value: hit, provider, costUsd: 0, cached: true };
    }
  }

  let result: Metered<unknown>;
  try {
    result = await run();
  } catch (error) {
    await deps.recorder.record({
      ...base,
      provider,
      costUsd: 0,
      cached: false,
      status: 'failed',
      error: errorMessage(error),
    });
    deps.logger.log('warn', 'ai.operation.failed', {
      ...logFields,
      ms: now() - started,
      error: errorMessage(error),
    });
    throw error;
  }

  if (target && typeof result.value === 'string') await deps.cache.set(target.key, result.value);
  await deps.recorder.record({
    ...base,
    provider,
    costUsd: result.costUsd,
    cached: false,
    status: 'succeeded',
  });
  deps.logger.log('info', 'ai.operation.succeeded', {
    ...logFields,
    costUsd: result.costUsd,
    ms: now() - started,
  });
  return { value: result.value, provider, costUsd: result.costUsd, cached: false };
}
