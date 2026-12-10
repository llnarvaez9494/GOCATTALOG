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
  /** Prefijo de las URLs públicas de este almacenamiento (para verificar de qué tenant es). */
  readonly publicPrefix: string;
  /** Guarda el archivo y devuelve la URL pública (https://… o /api/assets/…). */
  put(key: string, bytes: Uint8Array, contentType: string): Promise<string>;
  /** Solo el driver de memoria sirve archivos él mismo (ruta /api/assets/[...key]). */
  get(key: string): Promise<StoredAsset | null>;
  /** Lee los bytes de un archivo propio por su URL (null si no es de aquí o no existe). */
  read(url: string): Promise<Uint8Array | null>;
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

const KEY_PATTERN = /^[a-z0-9-]+\/[a-z0-9-]+\.(png|jpg|webp|pdf|dwg|rvt|skp|ifc|glb|zip|xlsx|csv)$/;
export const isAssetKey = (key: string) => KEY_PATTERN.test(key);

/**
 * Almacenamiento en memoria. Con el prefijo por defecto lo sirve /api/assets; con otro prefijo
 * (p. ej. `memory://catalog-imports/`) es privado: solo se lee del lado servidor.
 */
export function createMemoryAssetStorage(
  prefix = '/api/assets/',
): AssetStorage & { objects: Map<string, StoredAsset> } {
  const objects = new Map<string, StoredAsset>();
  return {
    driver: 'memory',
    publicPrefix: prefix,
    objects,
    put(key, bytes, contentType) {
      if (!isAssetKey(key)) return Promise.reject(new Error('Clave de archivo inválida'));
      objects.set(key, { bytes, contentType });
      return Promise.resolve(`${prefix}${key}`);
    },
    get(key) {
      return Promise.resolve(objects.get(key) ?? null);
    },
    read(url) {
      if (!url.startsWith(prefix)) return Promise.resolve(null);
      return Promise.resolve(objects.get(url.slice(prefix.length))?.bytes ?? null);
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
    publicPrefix: `${base}/storage/v1/object/public/${bucket}/`,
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
    // Lectura autenticada (sirve también para buckets privados, como `catalog-imports`).
    async read(url) {
      const publicPrefix = `${base}/storage/v1/object/public/${bucket}/`;
      if (!url.startsWith(publicPrefix)) return null;
      const key = url.slice(publicPrefix.length);
      if (!isAssetKey(key)) return null;
      const res = await http(`${base}/storage/v1/object/${bucket}/${key}`, {
        headers: { authorization: `Bearer ${options.serviceRoleKey}` },
      });
      if (res.status === 404 || res.status === 400) return null;
      if (!res.ok) throw new Error(`Supabase Storage respondió ${String(res.status)}`);
      return new Uint8Array(await res.arrayBuffer());
    },
  };
}

/**
 * ¿La URL apunta a un archivo subido por OTRO tenant? Los enlaces externos (https://…) no
 * son nuestros y se aceptan; un archivo propio debe estar bajo `<tenantId>/`.
 */
export function isForeignAssetUrl(storage: AssetStorage, url: string, tenantId: string): boolean {
  for (const prefix of new Set(['/api/assets/', storage.publicPrefix])) {
    if (url.startsWith(prefix)) return !url.startsWith(`${prefix}${tenantId}/`);
  }
  return false;
}

/* ───────── Archivos del catálogo (Prompt 07) ───────── */

export const CATALOG_FILE_KINDS = {
  image: { max: 10 * 1024 * 1024 },
  pdf: { max: 25 * 1024 * 1024 },
  cad: { max: 50 * 1024 * 1024 },
  revit: { max: 50 * 1024 * 1024 },
  sketchup: { max: 50 * 1024 * 1024 },
  ifc: { max: 50 * 1024 * 1024 },
  model3d: { max: 50 * 1024 * 1024 },
  zip: { max: 50 * 1024 * 1024 },
} as const;
export type CatalogFileKind = keyof typeof CATALOG_FILE_KINDS;
export const CATALOG_UPLOAD_MAX_BYTES = 50 * 1024 * 1024;

export interface SniffedFile {
  kind: CatalogFileKind;
  contentType: string;
  ext: string;
}

const startsWith = (b: Uint8Array, sig: readonly number[], offset = 0) =>
  b.length >= offset + sig.length && sig.every((x, i) => b[offset + i] === x);
const ascii = (text: string) => Array.from({ length: text.length }, (_, i) => text.charCodeAt(i));

/**
 * Tipo real de un archivo del catálogo por su firma (magic bytes). Nada de HTML, SVG ni
 * ejecutables: lo que no se reconoce se rechaza.
 */
export function sniffCatalogFile(bytes: Uint8Array): SniffedFile | null {
  const image = sniffImageType(bytes);
  if (image) return { kind: 'image', contentType: image, ext: EXTENSION_OF[image] };
  if (startsWith(bytes, ascii('%PDF-'))) {
    return { kind: 'pdf', contentType: 'application/pdf', ext: 'pdf' };
  }
  // AutoCAD DWG: "AC10xx" (versión del formato).
  if (startsWith(bytes, ascii('AC10'))) {
    return { kind: 'cad', contentType: 'image/vnd.dwg', ext: 'dwg' };
  }
  // Revit (.rvt/.rfa) es un contenedor OLE2 (Compound File).
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    return { kind: 'revit', contentType: 'application/octet-stream', ext: 'rvt' };
  }
  // SketchUp: FF FE FF 0E + "SketchUp Model" en UTF-16LE.
  if (startsWith(bytes, [0xff, 0xfe, 0xff, 0x0e, 0x53, 0x00, 0x6b, 0x00])) {
    return { kind: 'sketchup', contentType: 'application/vnd.sketchup.skp', ext: 'skp' };
  }
  if (startsWith(bytes, ascii('ISO-10303-21;'))) {
    return { kind: 'ifc', contentType: 'application/x-step', ext: 'ifc' };
  }
  if (startsWith(bytes, ascii('glTF'))) {
    return { kind: 'model3d', contentType: 'model/gltf-binary', ext: 'glb' };
  }
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    return { kind: 'zip', contentType: 'application/zip', ext: 'zip' };
  }
  return null;
}

/**
 * Evidencia del diseñador (Prompt 09.5): bucket PRIVADO `designer-evidence`. PDF, PNG, JPEG
 * o WEBP de hasta 10 MB. Nunca se sirve por URL pública: /api/designer-evidence verifica quién
 * lo pide.
 */
export const EVIDENCE_BUCKET = 'designer-evidence';
export const MEMORY_EVIDENCE_PREFIX = 'memory://designer-evidence/';
export const EVIDENCE_MAX_BYTES = 10 * 1024 * 1024;

export function sniffEvidenceFile(
  bytes: Uint8Array,
): { contentType: string; ext: 'pdf' | 'png' | 'jpg' | 'webp' } | null {
  const image = sniffImageType(bytes);
  if (image) return { contentType: image, ext: EXTENSION_OF[image] };
  const head = String.fromCharCode(...bytes.slice(0, 5));
  return head === '%PDF-' ? { contentType: 'application/pdf', ext: 'pdf' } : null;
}
