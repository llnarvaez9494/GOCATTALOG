import { isAIError } from '@gocattalog/ai-provider';
import { and, eq, gt, lt, schema } from '@gocattalog/db';
import {
  MATCH_CROP_MAX_BYTES,
  MATCH_QUERY_TTL_MS,
  matchSearchInputSchema,
  matchStartInputSchema,
  type MatchFilters,
} from '@gocattalog/domain';
import { TRPCError } from '@trpc/server';

import { sniffImageType } from '../assets';
import { approvedTenantsOf, searchMatches, vectorLiteral } from '../finder-match';
import { FINDER_RATE_LIMITS } from '../rate-limit';
import { designerProcedure, enforceRateLimits, router, type Context } from '../trpc';

export const MATCH_ERRORS = {
  PHOTO_NOT_FOUND: 'PHOTO_NOT_FOUND',
  OBJECT_NOT_FOUND: 'OBJECT_NOT_FOUND',
  /** El objeto no tiene categoría de oficina (p. ej. una planta): no hay catálogo que buscar. */
  NO_CATEGORY: 'NO_CATEGORY',
  INVALID_CROP: 'INVALID_CROP',
  EMBED_FAILED: 'EMBED_FAILED',
  /** El vector temporal venció (30 min) o no es de este diseñador: volver a buscar. */
  QUERY_EXPIRED: 'QUERY_EXPIRED',
} as const;

const fail = (code: TRPCError['code'], message: string) => new TRPCError({ code, message });

async function search(
  ctx: Context,
  designerId: string,
  query: { id: string; officeCategory: string; label: string; objectId: string },
  filters: MatchFilters,
) {
  const out = await searchMatches(ctx.services.db, {
    queryId: query.id,
    category: query.officeCategory,
    filters,
    linkedTenants: await approvedTenantsOf(ctx.services.db, designerId),
  });
  return {
    queryId: query.id,
    objectId: query.objectId,
    category: query.officeCategory,
    label: query.label,
    filters,
    ...out,
  };
}

/**
 * Finder Match (Prompt 14): clic en un objeto detectado → productos del catálogo parecidos.
 *  - start: recibe el recorte (lo hace el navegador con la caja del objeto), genera su embedding
 *    con el modelo configurado, lo guarda TEMPORALMENTE y devuelve el Top 10.
 *  - search: re-filtra con el vector guardado (sin volver a llamar al modelo).
 */
export const finderMatchRouter = router({
  start: designerProcedure.input(matchStartInputSchema).mutation(async ({ ctx, input }) => {
    const designerId = ctx.designer.id;
    const db = ctx.services.db;
    const [photo] = await db
      .select({ detections: schema.spacePhotos.detections, status: schema.spacePhotos.status })
      .from(schema.spacePhotos)
      .where(
        and(
          eq(schema.spacePhotos.id, input.photoId),
          eq(schema.spacePhotos.designerId, designerId),
        ),
      )
      .limit(1);
    if (photo?.status !== 'ready') throw fail('NOT_FOUND', MATCH_ERRORS.PHOTO_NOT_FOUND);
    const object = photo.detections.find((o) => o.id === input.objectId);
    if (!object) throw fail('NOT_FOUND', MATCH_ERRORS.OBJECT_NOT_FOUND);
    if (!object.category) throw fail('PRECONDITION_FAILED', MATCH_ERRORS.NO_CATEGORY);

    const bytes = new Uint8Array(Buffer.from(input.crop.base64, 'base64'));
    if (
      bytes.length === 0 ||
      bytes.length > MATCH_CROP_MAX_BYTES ||
      sniffImageType(bytes) !== input.crop.mimeType
    ) {
      throw fail('BAD_REQUEST', MATCH_ERRORS.INVALID_CROP);
    }

    await enforceRateLimits(ctx, [[FINDER_RATE_LIMITS.matchPerUser, ctx.user.id]]);

    const embedder = ctx.services.finderEmbedder;
    let embedding: number[];
    try {
      const r = await embedder.embedImage({ bytes, mimeType: input.crop.mimeType });
      vectorLiteral(r.value); // valida 1024 números finitos antes de guardar
      embedding = r.value;
      await db.insert(schema.imageGenerations).values({
        tenantId: null,
        designerId,
        operation: 'embed_image',
        provider: embedder.name,
        costUsd: r.costUsd.toFixed(4),
      });
    } catch (error) {
      await db.insert(schema.imageGenerations).values({
        tenantId: null,
        designerId,
        operation: 'embed_image',
        status: 'failed',
        provider: embedder.name,
        error: isAIError(error) ? error.code : 'EMBED_ERROR',
      });
      throw fail('SERVICE_UNAVAILABLE', MATCH_ERRORS.EMBED_FAILED);
    }

    const now = ctx.services.now();
    // Limpieza oportunista: los vectores temporales vencidos no se acumulan.
    await db.delete(schema.finderMatchQueries).where(lt(schema.finderMatchQueries.expiresAt, now));
    const [query] = await db
      .insert(schema.finderMatchQueries)
      .values({
        designerId,
        photoId: input.photoId,
        objectId: object.id,
        officeCategory: object.category,
        label: object.label,
        embedding,
        provider: embedder.name,
        createdAt: now,
        expiresAt: new Date(now.getTime() + MATCH_QUERY_TTL_MS),
      })
      .returning();
    if (!query) throw new Error('No se pudo guardar la consulta');
    return search(ctx, designerId, query, input.filters ?? {});
  }),

  search: designerProcedure.input(matchSearchInputSchema).query(async ({ ctx, input }) => {
    const designerId = ctx.designer.id;
    const [query] = await ctx.services.db
      .select({
        id: schema.finderMatchQueries.id,
        officeCategory: schema.finderMatchQueries.officeCategory,
        label: schema.finderMatchQueries.label,
        objectId: schema.finderMatchQueries.objectId,
      })
      .from(schema.finderMatchQueries)
      .where(
        and(
          eq(schema.finderMatchQueries.id, input.queryId),
          eq(schema.finderMatchQueries.designerId, designerId),
          gt(schema.finderMatchQueries.expiresAt, ctx.services.now()),
        ),
      )
      .limit(1);
    if (!query) throw fail('NOT_FOUND', MATCH_ERRORS.QUERY_EXPIRED);
    return search(ctx, designerId, query, input.filters);
  }),
});
