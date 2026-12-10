import type { ImageCodec, Transport } from '../upload';

/**
 * Códec y transporte de la web para la subida de fotos del Finder (Prompt 11). Fuera de
 * `upload/` para que la app móvil (sin DOM) nunca los vea.
 *
 * - Decodifica con createImageBitmap respetando la orientación EXIF. Safari decodifica HEIC;
 *   Chrome y Firefox no (la UI muestra `heicUnsupported`).
 * - Re-codifica a JPEG en un canvas (fondo blanco: un PNG transparente no queda negro). Al
 *   re-codificar se pierden los metadatos EXIF/GPS de la foto original.
 */
export const canvasCodec: ImageCodec<File> = {
  async decode(file) {
    if (typeof createImageBitmap !== 'function') return null;
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const size = { width: bitmap.width, height: bitmap.height };
      bitmap.close();
      return size.width > 0 && size.height > 0 ? size : null;
    } catch {
      return null;
    }
  },

  async encode(file, width, height, quality) {
    const bitmap = await createImageBitmap(file, {
      imageOrientation: 'from-image',
      resizeWidth: width,
      resizeHeight: height,
      resizeQuality: 'high',
    });
    try {
      if (typeof OffscreenCanvas === 'function') {
        const canvas = new OffscreenCanvas(width, height);
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Sin contexto 2D');
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(bitmap, 0, 0, width, height);
        return await canvas.convertToBlob({ type: 'image/jpeg', quality });
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Sin contexto 2D');
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(bitmap, 0, 0, width, height);
      return await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (blob) => {
            if (blob) resolve(blob);
            else reject(new Error('toBlob devolvió null'));
          },
          'image/jpeg',
          quality,
        );
      });
    } finally {
      bitmap.close();
    }
  },

  original(file) {
    return Promise.resolve(file);
  },
};

/** PUT con XMLHttpRequest: fetch no informa el progreso de subida. */
export const xhrTransport: Transport = (request, onProgress) =>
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
    xhr.onabort = () => {
      reject(new Error('aborted'));
    };
    xhr.send(request.body);
  });
