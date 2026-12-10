/**
 * Subida de fotos del Finder (Prompt 11): lógica compartida por web y móvil. Sin DOM, sin
 * next-intl y sin React Native; se importa como `@gocattalog/ui/upload`.
 */
export {
  classifySpacePhoto,
  photoKindOf,
  SPACE_PHOTO_ACCEPT,
  type ClassifyResult,
  type PhotoFileLike,
  type PhotoKind,
} from './validate';
export {
  compressSpacePhoto,
  fitWithin,
  COMPRESSION_EDGES,
  COMPRESSION_QUALITIES,
  type CompressedPhoto,
  type CompressResult,
  type ImageCodec,
} from './compress';
export {
  createUploadController,
  uploadPercent,
  isBusy,
  UploadError,
  AUTO_RETRY_DELAYS_MS,
  type FinderUploadApi,
  type Transport,
  type TransportRequest,
  type UploadController,
  type UploadDeps,
  type UploadStage,
  type UploadState,
} from './controller';
export { useSpacePhotoUpload } from './use-space-photo-upload';
