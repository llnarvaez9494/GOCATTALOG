export type AIErrorCode =
  /** No hay Redis configurado o no responde: la cola no puede aceptar trabajos. */
  | 'AI_QUEUE_UNAVAILABLE'
  /** El proveedor falló (red, 429, 5xx…): se reintenta con backoff. */
  | 'AI_PROVIDER_ERROR'
  /** Error que no mejora reintentando (4xx, contenido moderado, entrada inválida). */
  | 'AI_PROVIDER_REJECTED'
  /** El job agotó sus reintentos (está en la dead-letter queue). */
  | 'AI_JOB_FAILED'
  /** El resultado no llegó a tiempo. */
  | 'AI_TIMEOUT'
  /** Configuración inválida (valor de variable de entorno desconocido). */
  | 'AI_CONFIG_ERROR';

export class AIError extends Error {
  readonly code: AIErrorCode;
  /** ¿Tiene sentido reintentar? La cola usa esto para decidir backoff o dead-letter directo. */
  readonly retryable: boolean;
  readonly details: Record<string, unknown>;

  constructor(
    code: AIErrorCode,
    message: string,
    options: { retryable?: boolean; cause?: unknown; details?: Record<string, unknown> } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = 'AIError';
    this.code = code;
    this.retryable = options.retryable ?? code === 'AI_PROVIDER_ERROR';
    this.details = options.details ?? {};
  }
}

export const isAIError = (error: unknown): error is AIError => error instanceof AIError;

export function queueUnavailable(reason: string, cause?: unknown): AIError {
  return new AIError('AI_QUEUE_UNAVAILABLE', `La cola de IA no está disponible: ${reason}`, {
    retryable: false,
    cause,
  });
}

export const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
