/**
 * @gocattalog/ai-provider — la ÚNICA capa que habla con proveedores de IA.
 * Regla: ningún componente de UI ni router llama a un proveedor directamente; todo entra por
 * `createAI(...).forScope(scope)` (cola BullMQ, cache por variante y registro de costos).
 */
export type {
  AIJobData,
  AIJobResult,
  AIOperation,
  AIProvider,
  AIScope,
  BoundingBox,
  ChatEditContext,
  DetectedObject,
  DetectionBackend,
  EditBackend,
  Metered,
  ReplaceObjectOptions,
} from './types';
export { AI_OPERATIONS } from './types';
export { AIError, isAIError, type AIErrorCode } from './errors';
export {
  aiEnvSchema,
  readAIEnv,
  DETECT_PROVIDERS,
  EDIT_PROVIDERS,
  type AIEnv,
  type DetectProviderName,
  type EditProviderName,
} from './env';
export {
  createJsonLogger,
  createMemoryLogger,
  silentLogger,
  type Logger,
  type LogLevel,
} from './logger';
export {
  computeVariantHash,
  createMemoryCache,
  createRedisCache,
  variantCacheKey,
  type VariantCache,
} from './cache';
export {
  createDbCostRecorder,
  createMemoryCostRecorder,
  type CostEntry,
  type CostRecorder,
} from './cost';
export {
  createLocalStorage,
  createMemoryStorage,
  createSupabaseStorage,
  type ObjectStorage,
} from './storage';
export { createStorage, resolveProviders, type ResolvedProviders } from './select';
export { executeOperation, type ExecutorDeps } from './executor';
export {
  connectRedis,
  createAIQueueProducer,
  deadLetterQueueName,
  startAIWorker,
  type AIQueueProducer,
  type AIWorkerHandle,
  type DeadLetter,
  type QueueSettings,
} from './queue';
export {
  createAI,
  createAIRuntime,
  startAIWorkerFromEnv,
  type AIClient,
  type AIDeps,
  type AIRuntime,
} from './client';
export { STUB_COSTS_USD } from './providers/stub';
export { categoryForLabel } from './labels';
