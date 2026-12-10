import { createTRPCClient, httpBatchLink, routerType, TRPCClientError } from '@trpc/client';

import type { AppRouter } from '@/server/router';

/**
 * Cliente tRPC del navegador. El token de sesión va en Authorization: Bearer (el servidor
 * nunca lee rol ni tenant del cliente; los saca de la base).
 */
export const SESSION_STORAGE_KEY = 'gc_session';

export function readToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function writeToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  if (token) window.localStorage.setItem(SESSION_STORAGE_KEY, token);
  else window.localStorage.removeItem(SESSION_STORAGE_KEY);
}

export const api = createTRPCClient({
  router: routerType<AppRouter>(),
  links: [
    httpBatchLink({
      url: '/api/trpc',
      headers() {
        const token = readToken();
        return token ? { authorization: `Bearer ${token}` } : {};
      },
    }),
  ],
});

/** Código tRPC y mensaje de negocio de un error (UNAUTHORIZED, STEP_NOT_REACHED…). */
export function trpcErrorOf(error: unknown): { code: string | null; message: string } {
  if (error instanceof TRPCClientError) {
    const data = error.data as { code?: string } | undefined;
    return { code: data?.code ?? null, message: error.message };
  }
  return { code: null, message: error instanceof Error ? error.message : String(error) };
}

/** Sube el logo del tenant (multipart) y devuelve su URL. */
export async function uploadLogo(file: File): Promise<string> {
  const body = new FormData();
  body.append('file', file);
  const token = readToken();
  const res = await fetch('/api/uploads/logo', {
    method: 'POST',
    body,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  const json = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
  if (!res.ok || !json.url) throw new Error(json.error ?? `HTTP ${String(res.status)}`);
  return json.url;
}

/** Sube un archivo del catálogo (purpose = `asset:<tipo>`, main_image, variant_image, certification). */
export async function uploadCatalogFile(
  file: File,
  purpose: string,
): Promise<{ url: string; fileName: string | null }> {
  const body = new FormData();
  body.append('file', file);
  body.append('purpose', purpose);
  const token = readToken();
  const res = await fetch('/api/uploads/catalog', {
    method: 'POST',
    body,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  const json = (await res.json().catch(() => ({}))) as {
    url?: string;
    fileName?: string | null;
    error?: string;
  };
  if (!res.ok || !json.url) throw new Error(json.error ?? `HTTP ${String(res.status)}`);
  return { url: json.url, fileName: json.fileName ?? null };
}

/** Error de subida con el código del servidor (UNSUPPORTED_TYPE, TOO_LARGE…). */
export class UploadError extends Error {
  constructor(
    readonly code: string,
    readonly versionId: string | null = null,
  ) {
    super(code);
  }
}

/** Sube un catálogo para importar (xlsx/csv/pdf). Devuelve la versión que se está procesando. */
export async function uploadCatalogImport(
  file: File,
  scope: 'full' | 'partial' = 'partial',
): Promise<{ versionId: string }> {
  const body = new FormData();
  body.append('file', file);
  body.append('scope', scope);
  const token = readToken();
  const res = await fetch('/api/uploads/catalog-import', {
    method: 'POST',
    body,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  const json = (await res.json().catch(() => ({}))) as { versionId?: string; error?: string };
  if (!res.ok || !json.versionId) {
    throw new UploadError(json.error ?? `HTTP_${String(res.status)}`, json.versionId ?? null);
  }
  return { versionId: json.versionId };
}
