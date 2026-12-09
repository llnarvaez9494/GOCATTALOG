/**
 * Archivos que sube un tenant (por ahora: el logo del onboarding). Producción: Supabase
 * Storage, bucket público `tenant-assets`. Demo y tests: memoria, servido por /api/assets.
 */
export interface StoredAsset {
  bytes: Uint8Array;
  contentType: string;
}

export interface AssetStorage {
  readonly driver: 'memory' | 'supabase';
  /** Guarda el archivo y devuelve la URL pública (https://… o /api/assets/…). */
  put(key: string, bytes: Uint8Array, contentType: string): Promise<string>;
  /** Solo el driver de memoria sirve archivos él mismo (ruta /api/assets/[...key]). */
  get(key: string): Promise<StoredAsset | null>;
}

/** Logos: PNG, JPEG o WEBP, máx. 2 MB. SVG NO (puede llevar scripts). */
export const LOGO_MAX_BYTES = 2 * 1024 * 1024;

/** Tipo real por los primeros bytes (no por la extensión ni por el Content-Type del cliente). */
export function sniffImageType(
  bytes: Uint8Array,
): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  const b = bytes;
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    return 'image/png';
  }
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (
    b.length >= 12 &&
    String.fromCharCode(b[0] ?? 0, b[1] ?? 0, b[2] ?? 0, b[3] ?? 0) === 'RIFF' &&
    String.fromCharCode(b[8] ?? 0, b[9] ?? 0, b[10] ?? 0, b[11] ?? 0) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export const EXTENSION_OF = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
} as const;

const KEY_PATTERN = /^[a-z0-9-]+\/[a-z0-9-]+\.(png|jpg|webp)$/;
export const isAssetKey = (key: string) => KEY_PATTERN.test(key);

export function createMemoryAssetStorage(): AssetStorage & { objects: Map<string, StoredAsset> } {
  const objects = new Map<string, StoredAsset>();
  return {
    driver: 'memory',
    objects,
    put(key, bytes, contentType) {
      if (!isAssetKey(key)) return Promise.reject(new Error('Clave de archivo inválida'));
      objects.set(key, { bytes, contentType });
      return Promise.resolve(`/api/assets/${key}`);
    },
    get(key) {
      return Promise.resolve(objects.get(key) ?? null);
    },
  };
}

export function createSupabaseAssetStorage(options: {
  url: string;
  serviceRoleKey: string;
  bucket?: string;
  fetch?: typeof fetch;
}): AssetStorage {
  const http = options.fetch ?? fetch;
  const bucket = options.bucket ?? 'tenant-assets';
  const base = options.url.replace(/\/$/, '');
  return {
    driver: 'supabase',
    async put(key, bytes, contentType) {
      if (!isAssetKey(key)) throw new Error('Clave de archivo inválida');
      const res = await http(`${base}/storage/v1/object/${bucket}/${key}`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${options.serviceRoleKey}`,
          'content-type': contentType,
          'x-upsert': 'true',
        },
        body: new Blob([new Uint8Array(bytes)], { type: contentType }),
      });
      if (!res.ok) throw new Error(`Supabase Storage respondió ${String(res.status)}`);
      return `${base}/storage/v1/object/public/${bucket}/${key}`;
    },
    get() {
      return Promise.resolve(null);
    },
  };
}
