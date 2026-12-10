import { SPACE_PHOTO_RAW_MAX_BYTES } from '@gocattalog/domain';

/**
 * Validación de la foto ANTES de comprimir (Prompt 11). Lógica pura, sin DOM ni React Native:
 * la usan la web y la app móvil.
 */
export type PhotoKind = 'jpeg' | 'png' | 'webp' | 'heic';

/** Lo mínimo que necesitamos de un archivo (File en web, asset de ImagePicker en móvil). */
export interface PhotoFileLike {
  name: string;
  /** MIME declarado. Puede venir vacío (HEIC en Windows/Chrome). */
  type: string;
  size: number;
}

export type ClassifyResult =
  { ok: true; kind: PhotoKind } | { ok: false; error: 'unsupported' | 'tooLarge' | 'empty' };

const BY_TYPE: Record<string, PhotoKind> = {
  'image/jpeg': 'jpeg',
  'image/jpg': 'jpeg',
  'image/pjpeg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heic',
  'image/heic-sequence': 'heic',
  'image/heif-sequence': 'heic',
};

const BY_EXTENSION: Record<string, PhotoKind> = {
  jpg: 'jpeg',
  jpeg: 'jpeg',
  png: 'png',
  webp: 'webp',
  heic: 'heic',
  heif: 'heic',
};

/** `accept` del input de archivo: JPG, PNG, WEBP y HEIC (también por extensión). */
export const SPACE_PHOTO_ACCEPT =
  'image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif';

export function photoKindOf(file: Pick<PhotoFileLike, 'name' | 'type'>): PhotoKind | null {
  const byType = BY_TYPE[file.type.toLowerCase()];
  if (byType) return byType;
  // Sin MIME (o genérico): decide la extensión. Un MIME de otra cosa (pdf, texto) no pasa.
  if (file.type && file.type !== 'application/octet-stream') return null;
  const ext = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? '';
  return BY_EXTENSION[ext] ?? null;
}

/** ¿Se puede intentar? Tipo de imagen admitido y tamaño ≤ 50 MB (luego se comprime a ≤ 10 MB). */
export function classifySpacePhoto(file: PhotoFileLike): ClassifyResult {
  if (file.size <= 0) return { ok: false, error: 'empty' };
  const kind = photoKindOf(file);
  if (!kind) return { ok: false, error: 'unsupported' };
  if (file.size > SPACE_PHOTO_RAW_MAX_BYTES) return { ok: false, error: 'tooLarge' };
  return { ok: true, kind };
}
