import { and, desc, eq, schema } from '@gocattalog/db';
import {
  createPhotoUploadInputSchema,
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
import { readImageSize, VIEW_URL_TTL_SECONDS } from '../space-photos-storage';
import { designerProcedure, enforceRateLimits, router, type Context } from '../trpc';

export const FINDER_ERRORS = {
  PROJECT_NOT_FOUND: 'PROJECT_NOT_FOUND',
  PHOTO_NOT_FOUND: 'PHOTO_NOT_FOUND',
  UPLOAD_MISSING: 'UPLOAD_MISSING',
  TOO_LARGE: 'TOO_LARGE',
  UNSUPPORTED_TYPE: 'UNSUPPORTED_TYPE',
  PHOTO_REJECTED: 'PHOTO_REJECTED',
} as const;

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
      const storageKey = `${designerId}/${photoId}.${EXTENSION_OF[input.contentType]}`;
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
    return { photo: await toPhoto(ctx, photo), project: projectOut(project) };
  }),
});
