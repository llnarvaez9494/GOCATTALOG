import { and, desc, eq, ne, or, lt, schema } from '@gocattalog/db';
import {
  addManualObjectInputSchema,
  createPhotoUploadInputSchema,
  DETECTION_STALE_MS,
  removeObjectInputSchema,
  startDetectionInputSchema,
  type DetectedOfficeObject,
  type PhotoDetection,
  createProjectInputSchema,
  photoIdInputSchema,
  projectIdInputSchema,
  renameProjectInputSchema,
  SPACE_PHOTO_MAX_BYTES,
  type PhotoUploadIntent,
  type SpacePhoto,
  type SpacePhotoContentType,
} from '@gocattalog/domain';
import { TRPCError } from '@trpc/server';

import { EXTENSION_OF, sniffImageType } from '../assets';
import { FINDER_RATE_LIMITS } from '../rate-limit';
import { detectFurniture, detectionErrorCode, storageNameSlug } from '../finder-detection';
import { readImageSize, VIEW_URL_TTL_SECONDS } from '../space-photos-storage';
import { designerProcedure, enforceRateLimits, router, type Context } from '../trpc';

export const FINDER_ERRORS = {
  PROJECT_NOT_FOUND: 'PROJECT_NOT_FOUND',
  PHOTO_NOT_FOUND: 'PHOTO_NOT_FOUND',
  UPLOAD_MISSING: 'UPLOAD_MISSING',
  TOO_LARGE: 'TOO_LARGE',
  UNSUPPORTED_TYPE: 'UNSUPPORTED_TYPE',
  PHOTO_REJECTED: 'PHOTO_REJECTED',
  PHOTO_NOT_READY: 'PHOTO_NOT_READY',
  OBJECT_NOT_FOUND: 'OBJECT_NOT_FOUND',
  TOO_MANY_OBJECTS: 'TOO_MANY_OBJECTS',
} as const;

/** Máximo de puntos (IA + manuales) por foto. */
const MAX_POINTS = 60;

const notFound = (message: string) => new TRPCError({ code: 'NOT_FOUND', message });

type PhotoRow = typeof schema.spacePhotos.$inferSelect;
type ProjectRow = typeof schema.finderProjects.$inferSelect;

async function toPhoto(ctx: Context, row: PhotoRow): Promise<SpacePhoto> {
  return {
    id: row.id,
    projectId: row.projectId,
    contentType: row.contentType as SpacePhotoContentType,
    sizeBytes: row.sizeBytes ?? 0,
    width: row.width,
    height: row.height,
    viewUrl: await ctx.services.spacePhotos.createReadUrl(row.storageKey, VIEW_URL_TTL_SECONDS),
  };
}

/** Una detección `running` vieja (el proceso murió, se cortó la red) cuenta como fallida. */
const isStale = (row: PhotoRow, now: Date) =>
  row.detectionStatus === 'running' &&
  (!row.detectionStartedAt ||
    now.getTime() - row.detectionStartedAt.getTime() > DETECTION_STALE_MS);

function detectionOut(row: PhotoRow, now: Date): PhotoDetection {
  const stale = isStale(row, now);
  return {
    status: stale ? 'failed' : row.detectionStatus,
    vocabulary: row.detectionVocabulary ?? null,
    objects: row.detections as DetectedOfficeObject[],
    error: stale ? 'timeout' : (row.detectionError ?? null),
    startedAt: row.detectionStartedAt?.toISOString() ?? null,
    finishedAt: row.detectionFinishedAt?.toISOString() ?? null,
  };
}

/** URL que se pasa a la IA: absoluta si el almacenamiento devuelve una ruta local (demo). */
function absoluteUrl(ctx: Context, url: string) {
  if (/^https?:\/\//i.test(url)) return url;
  return new URL(url, ctx.services.appUrl ?? 'http://localhost').toString();
}

async function readyPhoto(ctx: Context, designerId: string, photoId: string) {
  const photo = await ownPhoto(ctx, designerId, photoId);
  if (photo.status !== 'ready') {
    throw new TRPCError({ code: 'PRECONDITION_FAILED', message: FINDER_ERRORS.PHOTO_NOT_READY });
  }
  return photo;
}

async function saveObjects(ctx: Context, photoId: string, objects: DetectedOfficeObject[]) {
  const [row] = await ctx.services.db
    .update(schema.spacePhotos)
    .set({ detections: objects })
    .where(eq(schema.spacePhotos.id, photoId))
    .returning();
  if (!row) throw notFound(FINDER_ERRORS.PHOTO_NOT_FOUND);
  return detectionOut(row, ctx.services.now());
}

const projectOut = (p: ProjectRow) => ({
  id: p.id,
  name: p.name,
  createdAt: p.createdAt.toISOString(),
});

async function ownProject(ctx: Context, designerId: string, projectId: string) {
  const [project] = await ctx.services.db
    .select()
    .from(schema.finderProjects)
    .where(
      and(
        eq(schema.finderProjects.id, projectId),
        eq(schema.finderProjects.designerId, designerId),
      ),
    );
  if (!project) throw notFound(FINDER_ERRORS.PROJECT_NOT_FOUND);
  return project;
}

async function ownPhoto(ctx: Context, designerId: string, photoId: string) {
  const [photo] = await ctx.services.db
    .select()
    .from(schema.spacePhotos)
    .where(and(eq(schema.spacePhotos.id, photoId), eq(schema.spacePhotos.designerId, designerId)));
  if (!photo) throw notFound(FINDER_ERRORS.PHOTO_NOT_FOUND);
  return photo;
}

async function insertProject(ctx: Context, designerId: string, name: string | undefined) {
  await enforceRateLimits(ctx, [[FINDER_RATE_LIMITS.projectCreatePerUser, designerId]]);
  const [project] = await ctx.services.db
    .insert(schema.finderProjects)
    .values({ designerId, name: name ?? null })
    .returning();
  if (!project) throw new Error('No se pudo crear el proyecto');
  return project;
}

/**
 * Finder del diseñador (Prompt 11): proyectos y fotos del espacio. Todo filtrado por el
 * diseñador de la sesión; lo de otro diseñador responde NOT_FOUND (no se revela que existe).
 * Subida en 3 pasos: createPhotoUpload (URL firmada) → PUT directo al almacenamiento →
 * confirmPhotoUpload (el servidor lee los bytes y verifica tipo real y tamaño).
 */
export const finderRouter = router({
  createProject: designerProcedure
    .input(createProjectInputSchema)
    .mutation(async ({ ctx, input }) =>
      projectOut(await insertProject(ctx, ctx.designer.id, input.name)),
    ),

  renameProject: designerProcedure
    .input(renameProjectInputSchema)
    .mutation(async ({ ctx, input }) => {
      await ownProject(ctx, ctx.designer.id, input.projectId);
      const [project] = await ctx.services.db
        .update(schema.finderProjects)
        .set({ name: input.name, updatedAt: ctx.services.now() })
        .where(eq(schema.finderProjects.id, input.projectId))
        .returning();
      if (!project) throw notFound(FINDER_ERRORS.PROJECT_NOT_FOUND);
      return projectOut(project);
    }),

  getProject: designerProcedure.input(projectIdInputSchema).query(async ({ ctx, input }) => {
    const project = await ownProject(ctx, ctx.designer.id, input.projectId);
    const rows = await ctx.services.db
      .select()
      .from(schema.spacePhotos)
      .where(
        and(eq(schema.spacePhotos.projectId, project.id), eq(schema.spacePhotos.status, 'ready')),
      )
      .orderBy(desc(schema.spacePhotos.createdAt));
    return {
      project: projectOut(project),
      photos: await Promise.all(rows.map((r) => toPhoto(ctx, r))),
    };
  }),

  createPhotoUpload: designerProcedure
    .input(createPhotoUploadInputSchema)
    .mutation(async ({ ctx, input }): Promise<PhotoUploadIntent> => {
      const designerId = ctx.designer.id;
      const project = input.projectId
        ? await ownProject(ctx, designerId, input.projectId)
        : await insertProject(ctx, designerId, input.projectName);
      await enforceRateLimits(ctx, [[FINDER_RATE_LIMITS.photoUploadPerUser, designerId]]);
      const photoId = crypto.randomUUID();
      // El nombre legible va en la clave (privada): ayuda a soporte y a la convención del stub.
      const slug = storageNameSlug(input.originalName);
      const storageKey = `${designerId}/${photoId}${slug ? `-${slug}` : ''}.${EXTENSION_OF[input.contentType]}`;
      await ctx.services.db.insert(schema.spacePhotos).values({
        id: photoId,
        designerId,
        projectId: project.id,
        storageKey,
        contentType: input.contentType,
        originalName: input.originalName ?? null,
      });
      const upload = await ctx.services.spacePhotos.createUploadUrl(storageKey, input.contentType);
      return {
        projectId: project.id,
        photoId,
        upload: { ...upload, expiresAt: upload.expiresAt.toISOString() },
        maxBytes: SPACE_PHOTO_MAX_BYTES,
      };
    }),

  confirmPhotoUpload: designerProcedure
    .input(photoIdInputSchema)
    .mutation(async ({ ctx, input }) => {
      const photo = await ownPhoto(ctx, ctx.designer.id, input.photoId);
      if (photo.status === 'ready') return { photo: await toPhoto(ctx, photo) };
      if (photo.status === 'rejected') {
        throw new TRPCError({ code: 'BAD_REQUEST', message: FINDER_ERRORS.PHOTO_REJECTED });
      }
      const storage = ctx.services.spacePhotos;
      const bytes = await storage.read(photo.storageKey);
      if (!bytes || bytes.length === 0) {
        throw new TRPCError({ code: 'PRECONDITION_FAILED', message: FINDER_ERRORS.UPLOAD_MISSING });
      }
      const type = sniffImageType(bytes);
      const problem =
        bytes.length > SPACE_PHOTO_MAX_BYTES
          ? FINDER_ERRORS.TOO_LARGE
          : type
            ? null
            : FINDER_ERRORS.UNSUPPORTED_TYPE;
      if (problem || !type) {
        await storage.remove(photo.storageKey);
        await ctx.services.db
          .update(schema.spacePhotos)
          .set({ status: 'rejected' })
          .where(eq(schema.spacePhotos.id, photo.id));
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: problem ?? FINDER_ERRORS.UNSUPPORTED_TYPE,
        });
      }
      const size = readImageSize(bytes);
      const [ready] = await ctx.services.db
        .update(schema.spacePhotos)
        .set({
          status: 'ready',
          contentType: type,
          sizeBytes: bytes.length,
          width: size?.width ?? null,
          height: size?.height ?? null,
          uploadedAt: ctx.services.now(),
        })
        .where(eq(schema.spacePhotos.id, photo.id))
        .returning();
      if (!ready) throw notFound(FINDER_ERRORS.PHOTO_NOT_FOUND);
      return { photo: await toPhoto(ctx, ready) };
    }),

  getPhoto: designerProcedure.input(photoIdInputSchema).query(async ({ ctx, input }) => {
    const photo = await ownPhoto(ctx, ctx.designer.id, input.photoId);
    if (photo.status !== 'ready') throw notFound(FINDER_ERRORS.PHOTO_NOT_FOUND);
    const project = await ownProject(ctx, ctx.designer.id, photo.projectId);
    return {
      photo: await toPhoto(ctx, photo),
      project: projectOut(project),
      detection: detectionOut(photo, ctx.services.now()),
    };
  }),

  /* ───────── Detección del mobiliario (Prompt 12) ───────── */

  getDetection: designerProcedure.input(photoIdInputSchema).query(async ({ ctx, input }) => {
    const photo = await readyPhoto(ctx, ctx.designer.id, input.photoId);
    return detectionOut(photo, ctx.services.now());
  }),

  /**
   * Detecta el mobiliario con la IA y guarda el resultado en space_photos (al recargar no se
   * vuelve a procesar). Idempotente: si ya hay resultado o hay una detección en curso, la
   * devuelve. La UI no se bloquea: muestra "Analizando espacio…" y, si recarga, sondea
   * getDetection mientras el estado sea `running`.
   */
  startDetection: designerProcedure
    .input(startDetectionInputSchema)
    .mutation(async ({ ctx, input }): Promise<PhotoDetection> => {
      const designerId = ctx.designer.id;
      const { db, now } = ctx.services;
      const photo = await readyPhoto(ctx, designerId, input.photoId);
      const startedAt = now();
      if (photo.detectionStatus === 'running' && !isStale(photo, startedAt)) {
        return detectionOut(photo, startedAt);
      }
      if (photo.detectionStatus === 'succeeded' && !input.force) {
        return detectionOut(photo, startedAt);
      }
      await enforceRateLimits(ctx, [[FINDER_RATE_LIMITS.detectionPerUser, designerId]]);

      // Toma atómica: solo un request pasa a `running` (dos clics no cobran dos veces).
      const staleBefore = new Date(startedAt.getTime() - DETECTION_STALE_MS);
      const [claimed] = await db
        .update(schema.spacePhotos)
        .set({ detectionStatus: 'running', detectionStartedAt: startedAt, detectionError: null })
        .where(
          and(
            eq(schema.spacePhotos.id, photo.id),
            or(
              ne(schema.spacePhotos.detectionStatus, 'running'),
              lt(schema.spacePhotos.detectionStartedAt, staleBefore),
            ),
          ),
        )
        .returning();
      if (!claimed) return detectionOut(await ownPhoto(ctx, designerId, photo.id), now());

      const detector = ctx.services.finderDetector;
      const manual = (claimed.detections as DetectedOfficeObject[]).filter(
        (o) => o.source === 'manual',
      );
      try {
        const readUrl = await ctx.services.spacePhotos.createReadUrl(
          claimed.storageKey,
          VIEW_URL_TTL_SECONDS,
        );
        const outcome = await detectFurniture(detector, designerId, absoluteUrl(ctx, readUrl));
        const [done] = await db
          .update(schema.spacePhotos)
          .set({
            detectionStatus: 'succeeded',
            detectionVocabulary: outcome.vocabulary,
            detectionProvider: detector.provider,
            detectionError: null,
            detections: [...outcome.objects, ...manual],
            detectionFinishedAt: now(),
          })
          .where(eq(schema.spacePhotos.id, photo.id))
          .returning();
        if (!done) throw notFound(FINDER_ERRORS.PHOTO_NOT_FOUND);
        return detectionOut(done, now());
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        const [failed] = await db
          .update(schema.spacePhotos)
          .set({
            detectionStatus: 'failed',
            detectionProvider: detector.provider,
            detectionError: detectionErrorCode(error),
            detectionFinishedAt: now(),
          })
          .where(eq(schema.spacePhotos.id, photo.id))
          .returning();
        if (!failed) throw notFound(FINDER_ERRORS.PHOTO_NOT_FOUND);
        return detectionOut(failed, now());
      }
    }),

  /** "Añadir punto": caja manual donde el diseñador hizo clic, con la categoría que elige. */
  addManualObject: designerProcedure
    .input(addManualObjectInputSchema)
    .mutation(async ({ ctx, input }) => {
      const photo = await readyPhoto(ctx, ctx.designer.id, input.photoId);
      const objects = photo.detections as DetectedOfficeObject[];
      if (objects.length >= MAX_POINTS) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: FINDER_ERRORS.TOO_MANY_OBJECTS });
      }
      const object: DetectedOfficeObject = {
        id: `m-${crypto.randomUUID().slice(0, 8)}`,
        label: input.category,
        category: input.category,
        confidence: null,
        box: input.box,
        source: 'manual',
      };
      return { object, detection: await saveObjects(ctx, photo.id, [...objects, object]) };
    }),

  /** Quitar un punto (manual o de la IA) que el diseñador no quiere. */
  removeObject: designerProcedure
    .input(removeObjectInputSchema)
    .mutation(async ({ ctx, input }) => {
      const photo = await readyPhoto(ctx, ctx.designer.id, input.photoId);
      const objects = photo.detections as DetectedOfficeObject[];
      if (!objects.some((o) => o.id === input.objectId)) {
        throw notFound(FINDER_ERRORS.OBJECT_NOT_FOUND);
      }
      return saveObjects(
        ctx,
        photo.id,
        objects.filter((o) => o.id !== input.objectId),
      );
    }),
});
