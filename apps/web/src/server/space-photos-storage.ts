import { createHmac, timingSafeEqual } from 'node:crypto';

import { SPACE_PHOTO_MAX_BYTES } from '@gocattalog/domain';

import { isAssetKey } from './assets';

/**
 * Fotos del espacio del Finder (Prompt 11). El cliente sube DIRECTO al almacenamiento con una
 * URL firmada (el archivo no pasa por el servidor de la app); luego el servidor lee los bytes
 * y los verifica al confirmar. Producción: Supabase Storage, bucket PRIVADO `space-photos`.
 * Demo y tests: memoria, con URLs firmadas por HMAC servidas por /api/space-photos/*.
 */
export const SPACE_PHOTO_BUCKET = 'space-photos';
/** Vigencia de la URL de subida en memoria (Supabase usa 2 h fijas). */
export const UPLOAD_URL_TTL_MS = 15 * 60 * 1000;
/** Vigencia de la URL de lectura (vista previa). */
export const VIEW_URL_TTL_SECONDS = 600;

export interface SignedUpload {
  url: string;
  method: 'PUT';
  headers: Record<string, string>;
  expiresAt: Date;
}

export interface SpacePhotoStorage {
  readonly driver: 'memory' | 'supabase';
  createUploadUrl(key: string, contentType: string): Promise<SignedUpload>;
  /** Bytes del objeto (null si no existe). Solo del lado servidor. */
  read(key: string): Promise<Uint8Array | null>;
  /** ¿Existe el objeto? Sin descargarlo (HEAD): para checks baratos como la tela COM del carrito. */
  exists(key: string): Promise<boolean>;
  /** Escribe un archivo generado por el servidor (imágenes de Replace, Prompt 16). */
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  createReadUrl(key: string, ttlSeconds: number): Promise<string>;
  remove(key: string): Promise<void>;
}

const assertKey = (key: string) => {
  if (!isAssetKey(key)) throw new Error('Clave de archivo inválida');
};

/* ───────── Supabase ───────── */

export function createSupabaseSpacePhotoStorage(options: {
  url: string;
  serviceRoleKey: string;
  bucket?: string;
  fetch?: typeof fetch;
  now?: () => Date;
}): SpacePhotoStorage {
  const http = options.fetch ?? fetch;
  const bucket = options.bucket ?? SPACE_PHOTO_BUCKET;
  const base = `${options.url.replace(/\/$/, '')}/storage/v1`;
  const now = options.now ?? (() => new Date());
  const auth = { authorization: `Bearer ${options.serviceRoleKey}` };
  const fail = (res: Response) => new Error(`Supabase Storage respondió ${String(res.status)}`);
  return {
    driver: 'supabase',
    async createUploadUrl(key, contentType) {
      assertKey(key);
      const res = await http(`${base}/object/upload/sign/${bucket}/${key}`, {
        method: 'POST',
        headers: auth,
      });
      if (!res.ok) throw fail(res);
      const body = (await res.json()) as { url?: unknown };
      if (typeof body.url !== 'string') throw new Error('Supabase Storage: respuesta sin url');
      return {
        url: `${base}${body.url}`,
        method: 'PUT',
        headers: { 'content-type': contentType },
        // Supabase fija 2 h; avisamos un poco antes para pedir otra.
        expiresAt: new Date(now().getTime() + 110 * 60 * 1000),
      };
    },
    async read(key) {
      assertKey(key);
      const res = await http(`${base}/object/${bucket}/${key}`, { headers: auth });
      if (res.status === 404 || res.status === 400) return null;
      if (!res.ok) throw fail(res);
      return new Uint8Array(await res.arrayBuffer());
    },
    async exists(key) {
      assertKey(key);
      const res = await http(`${base}/object/${bucket}/${key}`, { method: 'HEAD', headers: auth });
      if (res.status === 404 || res.status === 400) return false;
      if (!res.ok) throw fail(res);
      return true;
    },
    async put(key, bytes, contentType) {
      assertKey(key);
      const res = await http(`${base}/object/${bucket}/${key}`, {
        method: 'POST',
        headers: { ...auth, 'content-type': contentType, 'x-upsert': 'true' },
        body: new Uint8Array(bytes),
      });
      if (!res.ok) throw fail(res);
    },
    async createReadUrl(key, ttlSeconds) {
      assertKey(key);
      const res = await http(`${base}/object/sign/${bucket}/${key}`, {
        method: 'POST',
        headers: { ...auth, 'content-type': 'application/json' },
        body: JSON.stringify({ expiresIn: ttlSeconds }),
      });
      if (!res.ok) throw fail(res);
      const body = (await res.json()) as { signedURL?: unknown };
      if (typeof body.signedURL !== 'string') throw new Error('Supabase Storage: sin signedURL');
      return `${base}${body.signedURL}`;
    },
    async remove(key) {
      assertKey(key);
      const res = await http(`${base}/object/${bucket}`, {
        method: 'DELETE',
        headers: { ...auth, 'content-type': 'application/json' },
        body: JSON.stringify({ prefixes: [key] }),
      });
      if (!res.ok) throw fail(res);
    },
  };
}

/* ───────── Memoria (demo y tests) ───────── */

interface TokenPayload {
  k: string;
  ct: string;
  max: number;
  exp: number;
  op: 'put' | 'get';
}

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
const sign = (secret: string, body: string) =>
  createHmac('sha256', `space-photos:${secret}`).update(body).digest('base64url');

export function signSpacePhotoToken(secret: string, payload: TokenPayload): string {
  const body = b64(JSON.stringify(payload));
  return `${body}.${sign(secret, body)}`;
}

export type TokenCheck =
  | { ok: true; key: string; contentType: string; maxBytes: number }
  | { ok: false; error: 'INVALID_TOKEN' | 'EXPIRED' };

export function verifySpacePhotoToken(
  secret: string,
  token: string | null,
  op: 'put' | 'get',
  now: Date,
): TokenCheck {
  const [body, mac] = (token ?? '').split('.');
  if (!body || !mac) return { ok: false, error: 'INVALID_TOKEN' };
  const expected = Buffer.from(sign(secret, body));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    return { ok: false, error: 'INVALID_TOKEN' };
  }
  let payload: TokenPayload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenPayload;
  } catch {
    return { ok: false, error: 'INVALID_TOKEN' };
  }
  if (payload.op !== op || !isAssetKey(payload.k)) return { ok: false, error: 'INVALID_TOKEN' };
  if (payload.exp < now.getTime()) return { ok: false, error: 'EXPIRED' };
  return { ok: true, key: payload.k, contentType: payload.ct, maxBytes: payload.max };
}

export const MEMORY_UPLOAD_PATH = '/api/space-photos/upload';
export const MEMORY_FILE_PATH = '/api/space-photos/file';

export function createMemorySpacePhotoStorage(options: {
  secret: string;
  now: () => Date;
}): SpacePhotoStorage & {
  readonly driver: 'memory';
  readonly secret: string;
  readonly now: () => Date;
  objects: Map<string, { bytes: Uint8Array; contentType: string }>;
  store(key: string, bytes: Uint8Array, contentType: string): void;
} {
  const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
  return {
    driver: 'memory',
    secret: options.secret,
    now: options.now,
    objects,
    store(key, bytes, contentType) {
      assertKey(key);
      objects.set(key, { bytes, contentType });
    },
    createUploadUrl(key, contentType) {
      assertKey(key);
      const expiresAt = new Date(options.now().getTime() + UPLOAD_URL_TTL_MS);
      const token = signSpacePhotoToken(options.secret, {
        k: key,
        ct: contentType,
        max: SPACE_PHOTO_MAX_BYTES,
        exp: expiresAt.getTime(),
        op: 'put',
      });
      return Promise.resolve({
        url: `${MEMORY_UPLOAD_PATH}?token=${token}`,
        method: 'PUT',
        headers: { 'content-type': contentType },
        expiresAt,
      });
    },
    read(key) {
      return Promise.resolve(objects.get(key)?.bytes ?? null);
    },
    exists(key) {
      return Promise.resolve(objects.has(key));
    },
    put(key, bytes, contentType) {
      assertKey(key);
      objects.set(key, { bytes, contentType });
      return Promise.resolve();
    },
    createReadUrl(key, ttlSeconds) {
      assertKey(key);
      const token = signSpacePhotoToken(options.secret, {
        k: key,
        ct: objects.get(key)?.contentType ?? 'application/octet-stream',
        max: 0,
        exp: options.now().getTime() + ttlSeconds * 1000,
        op: 'get',
      });
      // `name` es informativo (como la ruta en la URL firmada de Supabase); manda el token.
      const name = encodeURIComponent(key.split('/').pop() ?? '');
      return Promise.resolve(`${MEMORY_FILE_PATH}?token=${token}&name=${name}`);
    },
    remove(key) {
      objects.delete(key);
      return Promise.resolve();
    },
  };
}

/* ───────── Dimensiones de la imagen (para la detección del Prompt 12) ───────── */

/** Ancho y alto leyendo la cabecera de PNG, JPEG o WEBP (null si no se reconoce). */
export function readImageSize(b: Uint8Array): { width: number; height: number } | null {
  const u16be = (i: number) => ((b[i] ?? 0) << 8) | (b[i + 1] ?? 0);
  const u16le = (i: number) => (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8);
  const u24le = (i: number) => u16le(i) | ((b[i + 2] ?? 0) << 16);
  const u32be = (i: number) => u16be(i) * 65536 + u16be(i + 2);
  // PNG: IHDR en el byte 16.
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50) {
    return { width: u32be(16), height: u32be(20) };
  }
  // JPEG: buscar un marcador SOF (C0–CF salvo C4, C8, CC).
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = b[i + 1] ?? 0;
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      const isSof =
        marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSof) return { height: u16be(i + 5), width: u16be(i + 7) };
      i += 2 + u16be(i + 2);
    }
    return null;
  }
  // WEBP: VP8 / VP8L / VP8X.
  if (b.length >= 30 && String.fromCharCode(...b.subarray(8, 12)) === 'WEBP') {
    const chunk = String.fromCharCode(...b.subarray(12, 16));
    if (chunk === 'VP8 ') return { width: u16le(26) & 0x3fff, height: u16le(28) & 0x3fff };
    if (chunk === 'VP8L') {
      const bits = (b[21] ?? 0) | ((b[22] ?? 0) << 8) | ((b[23] ?? 0) << 16) | ((b[24] ?? 0) << 24);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    if (chunk === 'VP8X') return { width: u24le(24) + 1, height: u24le(27) + 1 };
  }
  return null;
}
