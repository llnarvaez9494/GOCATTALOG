import {
  SPACE_PHOTO_MAX_BYTES,
  SPACE_PHOTO_MAX_EDGE,
  SPACE_PHOTO_TARGET_BYTES,
  type SpacePhotoContentType,
} from '@gocattalog/domain';

import type { PhotoFileLike, PhotoKind } from './validate';

/**
 * Compresión automática antes de subir. El códec es de cada plataforma (canvas en web,
 * expo-image-manipulator en móvil); aquí solo la estrategia, para probarla sin navegador.
 */
export interface ImageCodec<I> {
  /** Ancho y alto ya orientados (EXIF). null = la plataforma no puede decodificarla. */
  decode(input: I): Promise<{ width: number; height: number } | null>;
  /** Re-codifica a JPEG con ese tamaño y calidad (0–1). Re-codificar quita EXIF/GPS. */
  encode(input: I, width: number, height: number, quality: number): Promise<Blob>;
  /** Los bytes originales, para subirlos tal cual cuando no se pueden decodificar. */
  original(input: I): Promise<Blob>;
}

export interface CompressedPhoto {
  blob: Blob;
  contentType: SpacePhotoContentType;
  width: number | null;
  height: number | null;
}

export type CompressResult =
  ({ ok: true } & CompressedPhoto) | { ok: false; error: 'heicUnsupported' | 'compressFailed' };

export const COMPRESSION_EDGES = [SPACE_PHOTO_MAX_EDGE, 2048, 1600, 1280] as const;
export const COMPRESSION_QUALITIES = [0.85, 0.72, 0.6] as const;

/** Escala para que el lado mayor no pase de `maxEdge` (nunca agranda). */
export function fitWithin(width: number, height: number, maxEdge: number) {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

const PASSTHROUGH: Partial<Record<PhotoKind, SpacePhotoContentType>> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

/**
 * Lado mayor ≤ 2560 px y JPEG con calidad decreciente hasta ≤ 4 MB. Si no se llega al
 * objetivo se acepta el resultado más chico siempre que sea ≤ 10 MB (el máximo del servidor).
 */
export async function compressSpacePhoto<I extends PhotoFileLike>(
  input: I,
  kind: PhotoKind,
  codec: ImageCodec<I>,
): Promise<CompressResult> {
  const decoded = await codec.decode(input).catch(() => null);
  if (!decoded) {
    if (kind === 'heic') return { ok: false, error: 'heicUnsupported' };
    const contentType = PASSTHROUGH[kind];
    if (contentType && input.size <= SPACE_PHOTO_MAX_BYTES) {
      return {
        ok: true,
        blob: await codec.original(input),
        contentType,
        width: null,
        height: null,
      };
    }
    return { ok: false, error: 'compressFailed' };
  }

  let smallest: { blob: Blob; width: number; height: number } | null = null;
  const tried = new Set<string>();
  for (const edge of COMPRESSION_EDGES) {
    const size = fitWithin(decoded.width, decoded.height, edge);
    const sizeKey = `${String(size.width)}x${String(size.height)}`;
    if (tried.has(sizeKey)) continue;
    tried.add(sizeKey);
    for (const quality of COMPRESSION_QUALITIES) {
      let blob: Blob;
      try {
        blob = await codec.encode(input, size.width, size.height, quality);
      } catch {
        return { ok: false, error: kind === 'heic' ? 'heicUnsupported' : 'compressFailed' };
      }
      if (blob.size > 0 && blob.size <= SPACE_PHOTO_TARGET_BYTES) {
        return { ok: true, blob, contentType: 'image/jpeg', ...size };
      }
      if (blob.size > 0 && (!smallest || blob.size < smallest.blob.size)) {
        smallest = { blob, ...size };
      }
    }
  }
  if (smallest && smallest.blob.size <= SPACE_PHOTO_MAX_BYTES) {
    return { ok: true, contentType: 'image/jpeg', ...smallest };
  }
  return { ok: false, error: 'compressFailed' };
}
