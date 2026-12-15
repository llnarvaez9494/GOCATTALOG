import { canvasCodec, xhrTransport } from '@gocattalog/ui';
import type { FinderUploadApi, UploadDeps } from '@gocattalog/ui/upload';

import { finderErrorOf } from './finder';
import { api, trpcErrorOf } from './trpc';

/**
 * Subida de imágenes de inspiración a un tablero: reutiliza el controlador de subida del
 * Finder (compresión, HEIC, reintentos, progreso) con la API de tableros.
 */
export function boardUploadDeps(boardId: string): UploadDeps<File> {
  const boardApi: FinderUploadApi = {
    createUpload: (input) =>
      api.boards.createImageUpload
        .mutate({
          boardId,
          contentType: input.contentType,
          sizeBytes: input.sizeBytes,
          ...(input.originalName ? { originalName: input.originalName } : {}),
        })
        .catch((e: unknown) => {
          throw finderErrorOf(e);
        }),
    confirm: (photoId) =>
      api.boards.confirmImageUpload
        .mutate({ imageId: photoId })
        .then((r) => r.image)
        .catch((e: unknown) => {
          throw finderErrorOf(e);
        }),
  };
  return { api: boardApi, codec: canvasCodec, transport: xhrTransport, project: () => ({}) };
}

/** Código de error del servidor → clave de boards.errors.* */
export function boardErrorKey(error: unknown) {
  const { code, message } = trpcErrorOf(error);
  if (code === 'TOO_MANY_REQUESTS') return 'rateLimited';
  if (message === 'LIMIT_REACHED') return 'limit';
  if (message === 'ORDER_STALE') return 'stale';
  if (message === 'PRODUCT_NOT_AVAILABLE') return 'productNotAvailable';
  if (message === 'PRODUCT_WITHOUT_IMAGE') return 'noImage';
  return 'generic';
}
export type BoardErrorKey = ReturnType<typeof boardErrorKey>;
