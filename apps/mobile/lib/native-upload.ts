import type { ImageCodec, Transport } from '@gocattalog/ui/upload';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

/** Foto elegida con expo-image-picker (cámara o galería), lista para el hook de subida. */
export interface PickedPhoto {
  uri: string;
  name: string;
  type: string;
  size: number;
  width: number;
  height: number;
}

const blobOf = async (uri: string) => (await fetch(uri)).blob();

/**
 * Códec nativo: expo-image-manipulator lee JPEG, PNG y HEIC (iOS) y guarda JPEG. Las
 * dimensiones vienen del picker (ya orientadas).
 */
export const nativeCodec: ImageCodec<PickedPhoto> = {
  decode(photo) {
    return Promise.resolve(
      photo.width > 0 && photo.height > 0 ? { width: photo.width, height: photo.height } : null,
    );
  },
  async encode(photo, width, height, quality) {
    const context = ImageManipulator.manipulate(photo.uri);
    context.resize({ width, height });
    const image = await context.renderAsync();
    const result = await image.saveAsync({ compress: quality, format: SaveFormat.JPEG });
    return blobOf(result.uri);
  },
  original(photo) {
    return blobOf(photo.uri);
  },
};

/** PUT con el XMLHttpRequest de React Native (informa el progreso de subida). */
export const nativeTransport: Transport = (request, onProgress) =>
  new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(request.method, request.url);
    for (const [name, value] of Object.entries(request.headers)) {
      xhr.setRequestHeader(name, value);
    }
    xhr.upload.onprogress = (event) => {
      onProgress(event.loaded, event.lengthComputable ? event.total : request.body.size);
    };
    xhr.onload = () => {
      resolve({ status: xhr.status });
    };
    xhr.onerror = () => {
      reject(new Error('network'));
    };
    xhr.ontimeout = () => {
      reject(new Error('timeout'));
    };
    xhr.send(request.body);
  });

/** Tamaño real cuando el picker no lo informa (Android a veces). */
export async function withSize(photo: Omit<PickedPhoto, 'size'> & { size?: number }) {
  if (photo.size && photo.size > 0) return { ...photo, size: photo.size };
  const blob = await blobOf(photo.uri);
  return { ...photo, size: blob.size };
}
