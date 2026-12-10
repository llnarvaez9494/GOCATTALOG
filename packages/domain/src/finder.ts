import { z } from 'zod';

/**
 * Finder del diseñador (Prompt 11): proyecto + foto del espacio de oficina. Reglas que
 * comparten el servidor, la web y la app móvil.
 */

/** Máximo que se SUBE (después de comprimir). El servidor lo exige dos veces. */
export const SPACE_PHOTO_MAX_BYTES = 10 * 1024 * 1024;
/** Máximo que se ACEPTA del usuario antes de comprimir (una foto de 20 MB debe pasar). */
export const SPACE_PHOTO_RAW_MAX_BYTES = 50 * 1024 * 1024;
/** Tamaño al que apunta la compresión automática. */
export const SPACE_PHOTO_TARGET_BYTES = 4 * 1024 * 1024;
/** Lado mayor máximo tras comprimir (px). */
export const SPACE_PHOTO_MAX_EDGE = 2560;

/** Tipos que se guardan. HEIC se convierte a JPEG en el cliente antes de subir. */
export const SPACE_PHOTO_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type SpacePhotoContentType = (typeof SPACE_PHOTO_CONTENT_TYPES)[number];

export const SPACE_PHOTO_STATUSES = ['pending', 'ready', 'rejected'] as const;
export type SpacePhotoStatus = (typeof SPACE_PHOTO_STATUSES)[number];

export const FINDER_PROJECT_STATUSES = ['draft', 'archived'] as const;
export type FinderProjectStatus = (typeof FINDER_PROJECT_STATUSES)[number];

export const projectNameSchema = z.string().trim().min(1).max(120);

export const createProjectInputSchema = z.object({ name: projectNameSchema.optional() });
export const renameProjectInputSchema = z.object({
  projectId: z.uuid(),
  name: projectNameSchema,
});
export const projectIdInputSchema = z.object({ projectId: z.uuid() });
export const photoIdInputSchema = z.object({ photoId: z.uuid() });

/** Pedir una URL firmada para subir una foto (crea el proyecto si no se indica uno). */
export const createPhotoUploadInputSchema = z.object({
  projectId: z.uuid().optional(),
  projectName: projectNameSchema.optional(),
  contentType: z.enum(SPACE_PHOTO_CONTENT_TYPES),
  sizeBytes: z.int().min(1).max(SPACE_PHOTO_MAX_BYTES),
  originalName: z.string().trim().max(200).optional(),
});
export type CreatePhotoUploadInput = z.infer<typeof createPhotoUploadInputSchema>;

export const uploadTargetSchema = z.object({
  url: z.string().min(1),
  method: z.literal('PUT'),
  headers: z.record(z.string(), z.string()),
  expiresAt: z.string(),
});
export type UploadTarget = z.infer<typeof uploadTargetSchema>;

export const photoUploadIntentSchema = z.object({
  projectId: z.uuid(),
  photoId: z.uuid(),
  upload: uploadTargetSchema,
  maxBytes: z.int(),
});
export type PhotoUploadIntent = z.infer<typeof photoUploadIntentSchema>;

export const spacePhotoSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  contentType: z.enum(SPACE_PHOTO_CONTENT_TYPES),
  sizeBytes: z.int(),
  width: z.int().nullable(),
  height: z.int().nullable(),
  viewUrl: z.string(),
});
export type SpacePhoto = z.infer<typeof spacePhotoSchema>;

/** Errores que la UI sabe explicar (claves i18n `finder.errors.*`). */
export const SPACE_PHOTO_ERROR_CODES = [
  'unsupported',
  'tooLarge',
  'empty',
  'heicUnsupported',
  'compressFailed',
  'network',
  'server',
  'rateLimited',
  'expired',
  'rejected',
  'notAuthenticated',
] as const;
export type SpacePhotoErrorCode = (typeof SPACE_PHOTO_ERROR_CODES)[number];

/** Errores que no se arreglan reintentando: hay que elegir otra foto. */
export const NON_RETRYABLE_PHOTO_ERRORS: readonly SpacePhotoErrorCode[] = [
  'unsupported',
  'tooLarge',
  'empty',
  'heicUnsupported',
  'compressFailed',
  'rejected',
  'notAuthenticated',
];
