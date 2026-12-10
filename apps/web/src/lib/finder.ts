import type { SpacePhotoErrorCode } from '@gocattalog/domain';
import { canvasCodec, xhrTransport } from '@gocattalog/ui';
import { UploadError, type FinderUploadApi, type UploadDeps } from '@gocattalog/ui/upload';

import { api, trpcErrorOf } from './trpc';

/** Traduce un error del servidor a un código que la UI sabe explicar (finder.errors.*). */
export function finderErrorOf(error: unknown): UploadError {
  const { code, message } = trpcErrorOf(error);
  const map = (c: SpacePhotoErrorCode | 'uploadMissing') => new UploadError(c);
  if (code === 'UNAUTHORIZED') return map('notAuthenticated');
  if (code === 'TOO_MANY_REQUESTS') return map('rateLimited');
  if (code === 'PRECONDITION_FAILED' && message === 'UPLOAD_MISSING') return map('uploadMissing');
  if (code === 'BAD_REQUEST' && message === 'TOO_LARGE') return map('tooLarge');
  if (code === 'BAD_REQUEST' && /UNSUPPORTED_TYPE|PHOTO_REJECTED/.test(message)) {
    return map('rejected');
  }
  // Sin código tRPC = la petición no llegó (red caída).
  return map(code ? 'server' : 'network');
}

export const webFinderApi: FinderUploadApi = {
  createUpload: (input) =>
    api.finder.createPhotoUpload.mutate(input).catch((e: unknown) => {
      throw finderErrorOf(e);
    }),
  confirm: (photoId) =>
    api.finder.confirmPhotoUpload
      .mutate({ photoId })
      .then((r) => r.photo)
      .catch((e: unknown) => {
        throw finderErrorOf(e);
      }),
};

/** Dependencias web del hook de subida: canvas para comprimir y XHR para el progreso. */
export function webUploadDeps(project: UploadDeps<File>['project']): UploadDeps<File> {
  return { api: webFinderApi, codec: canvasCodec, transport: xhrTransport, project };
}
