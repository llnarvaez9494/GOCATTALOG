import { AIError, errorMessage } from './errors';

export type Fetch = typeof fetch;

/**
 * Llama al proveedor y clasifica el fallo: red, 408, 429 y 5xx se reintentan (backoff de la
 * cola); el resto de 4xx no mejora reintentando y va directo a la dead-letter queue.
 */
export async function request(
  http: Fetch,
  provider: string,
  url: string,
  init?: RequestInit,
): Promise<Response> {
  let res: Response;
  try {
    res = await http(url, init);
  } catch (error) {
    throw new AIError('AI_PROVIDER_ERROR', `${provider}: error de red (${errorMessage(error)})`, {
      cause: error,
      details: { provider },
    });
  }
  if (res.ok) return res;
  const body = await res.text().catch(() => '');
  const retryable = res.status === 408 || res.status === 429 || res.status >= 500;
  throw new AIError(
    retryable ? 'AI_PROVIDER_ERROR' : 'AI_PROVIDER_REJECTED',
    `${provider}: HTTP ${String(res.status)} ${body.slice(0, 300)}`.trim(),
    { retryable, details: { provider, status: res.status } },
  );
}

export async function requestJson<T>(
  http: Fetch,
  provider: string,
  url: string,
  init?: RequestInit,
): Promise<T> {
  const res = await request(http, provider, url, init);
  try {
    return (await res.json()) as T;
  } catch (error) {
    throw new AIError('AI_PROVIDER_ERROR', `${provider}: respuesta no es JSON`, { cause: error });
  }
}

/** Descarga una imagen (de una URL http(s), data: o del storage propio). */
export async function fetchBytes(
  http: Fetch,
  provider: string,
  url: string,
  readLocal?: (url: string) => Promise<Uint8Array | null>,
): Promise<Uint8Array> {
  const local = readLocal ? await readLocal(url) : null;
  if (local) return local;
  const res = await request(http, provider, url);
  return new Uint8Array(await res.arrayBuffer());
}

export const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
