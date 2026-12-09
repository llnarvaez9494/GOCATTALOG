import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { AIError } from './errors';

/**
 * Dónde viven las imágenes que produce la IA (máscaras, renders). El cache por variante guarda
 * en Redis la URL de un objeto de aquí: la imagen se sirve desde storage, no desde Redis.
 */
export interface ObjectStorage {
  readonly driver: string;
  /** Guarda y devuelve la URL pública/legible del objeto. */
  put(key: string, bytes: Uint8Array, contentType: string): Promise<string>;
  /** Lee una URL producida por este storage (o null si no es suya). */
  read(url: string): Promise<Uint8Array | null>;
}

const safeKey = (key: string) => {
  if (!/^[\w./-]+$/.test(key) || key.includes('..')) {
    throw new AIError('AI_CONFIG_ERROR', `Clave de storage inválida: ${key}`, { retryable: false });
  }
  return key;
};

/** En memoria: tests y desarrollo efímero. URLs `memory://…`. */
export function createMemoryStorage(): ObjectStorage & { objects: Map<string, Uint8Array> } {
  const objects = new Map<string, Uint8Array>();
  return {
    driver: 'memory',
    objects,
    put(key, bytes) {
      objects.set(safeKey(key), bytes);
      return Promise.resolve(`memory://${key}`);
    },
    read(url) {
      if (!url.startsWith('memory://')) return Promise.resolve(null);
      return Promise.resolve(objects.get(url.slice('memory://'.length)) ?? null);
    },
  };
}

/** Disco local (desarrollo): URLs `file://`. */
export function createLocalStorage(dir: string): ObjectStorage {
  const root = resolve(dir);
  return {
    driver: 'local',
    async put(key, bytes) {
      const path = resolve(root, safeKey(key));
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, bytes);
      return pathToFileURL(path).href;
    },
    async read(url) {
      if (!url.startsWith('file://')) return null;
      const path = fileURLToPath(url);
      if (!path.startsWith(root)) return null;
      return new Uint8Array(await readFile(path));
    },
  };
}

/** Supabase Storage (producción): bucket público de lectura, escritura con service role. */
export function createSupabaseStorage(options: {
  url: string;
  serviceRoleKey: string;
  bucket: string;
  fetch?: typeof fetch;
}): ObjectStorage {
  const http = options.fetch ?? fetch;
  const base = options.url.replace(/\/$/, '');
  const publicPrefix = `${base}/storage/v1/object/public/${options.bucket}/`;
  return {
    driver: 'supabase',
    async put(key, bytes, contentType) {
      const res = await http(`${base}/storage/v1/object/${options.bucket}/${safeKey(key)}`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${options.serviceRoleKey}`,
          'content-type': contentType,
          'x-upsert': 'true',
        },
        body: Buffer.from(bytes),
      });
      if (!res.ok) {
        throw new AIError('AI_PROVIDER_ERROR', `Supabase Storage respondió ${String(res.status)}`, {
          retryable: res.status >= 500 || res.status === 429,
        });
      }
      return `${publicPrefix}${key}`;
    },
    async read(url) {
      if (!url.startsWith(publicPrefix)) return null;
      const res = await http(url);
      return res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
    },
  };
}
