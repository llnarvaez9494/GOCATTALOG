import type { SpacePhotoErrorCode } from '@gocattalog/domain';
import { UploadError } from '@gocattalog/ui/upload';

/**
 * Cliente mínimo de la API tRPC de la web (sin @trpc/client: la app móvil no importa el
 * código del servidor). Android emulador: http://10.0.2.2:3000/api/trpc; teléfono: IP de la LAN.
 */
// Expo sustituye EXPO_PUBLIC_* al empaquetar: hay que escribirlo literal.
const FROM_ENV = process.env.EXPO_PUBLIC_API_URL as string | undefined;
export const API_URL = FROM_ENV ?? 'http://localhost:3000/api/trpc';
export const API_ORIGIN = new URL(API_URL).origin;

/** URL absoluta (las del modo demo llegan relativas: /api/space-photos/...). */
export const absoluteUrl = (url: string) =>
  /^https?:\/\//.test(url) ? url : `${API_ORIGIN}${url}`;

export class ApiError extends Error {
  constructor(
    readonly code: string | null,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface TrpcEnvelope<T> {
  result?: { data?: T };
  error?: { message?: string; data?: { code?: string } };
}

async function call<T>(method: 'GET' | 'POST', path: string, input: unknown, token: string | null) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const url =
    method === 'GET'
      ? `${API_URL}/${path}?input=${encodeURIComponent(JSON.stringify(input))}`
      : `${API_URL}/${path}`;
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers,
      ...(method === 'POST' ? { body: JSON.stringify(input) } : {}),
    });
  } catch (error) {
    throw new ApiError(null, error instanceof Error ? error.message : 'network');
  }
  const body = (await res.json().catch(() => ({}))) as TrpcEnvelope<T>;
  if (body.error || !res.ok || body.result?.data === undefined) {
    throw new ApiError(
      body.error?.data?.code ?? 'INTERNAL_SERVER_ERROR',
      body.error?.message ?? `HTTP ${String(res.status)}`,
    );
  }
  return body.result.data;
}

export const trpcMutation = <T>(path: string, input: unknown, token: string | null) =>
  call<T>('POST', path, input, token);
export const trpcQuery = <T>(path: string, input: unknown, token: string | null) =>
  call<T>('GET', path, input, token);

/** Igual que en la web: error del servidor → código que la pantalla sabe explicar. */
export function finderErrorOf(error: unknown): UploadError {
  const code = error instanceof ApiError ? error.code : null;
  const message = error instanceof Error ? error.message : '';
  const map = (c: SpacePhotoErrorCode | 'uploadMissing') => new UploadError(c);
  if (code === 'UNAUTHORIZED') return map('notAuthenticated');
  if (code === 'TOO_MANY_REQUESTS') return map('rateLimited');
  if (code === 'PRECONDITION_FAILED' && message === 'UPLOAD_MISSING') return map('uploadMissing');
  if (code === 'BAD_REQUEST' && message === 'TOO_LARGE') return map('tooLarge');
  if (code === 'BAD_REQUEST' && /UNSUPPORTED_TYPE|PHOTO_REJECTED/.test(message)) {
    return map('rejected');
  }
  return map(code ? 'server' : 'network');
}
