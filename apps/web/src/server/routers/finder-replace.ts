import { and, desc, eq, isNotNull, schema, sql } from '@gocattalog/db';
import {
  FREE_REGENERATIONS_PER_SESSION,
  paddedBox,
  regenerationsRemaining,
  renderIdInputSchema,
  REPLACE_STALE_MS,
  replaceHistoryInputSchema,
  replacePromptContext,
  replaceSessionInputSchema,
  replaceStartInputSchema,
  type DetectedOfficeObject,
  type RenderErrorCode,
  type RenderStatus,
} from '@gocattalog/domain';
import { TRPCError } from '@trpc/server';

import { EXTENSION_OF } from '../assets';
import {
  CatalogValidationError,
  composeReplacement,
  REPLACE_ERRORS,
  renderErrorCode,
  resolveCatalogProduct,
  withReplaceTimeout,
  type CatalogProduct,
} from '../finder-replace';
import { FINDER_RATE_LIMITS } from '../rate-limit';
import { VIEW_URL_TTL_SECONDS } from '../space-photos-storage';
import { designerProcedure, enforceRateLimits, router, type Context } from '../trpc';

type SessionRow = typeof schema.finderReplaceSessions.$inferSelect;
type RenderRow = typeof schema.finderRenders.$inferSelect;
/** Contexto de designerProcedure: el guard agrega el perfil del diseñador. */
type DesignerContext = Context & { designer: { id: string; premiumStatus: 'free' | 'premium' } };

const fail = (code: TRPCError['code'], message: string) => new TRPCError({ code, message });

/** Errores de validación del catálogo → BAD_REQUEST / NOT_FOUND con código estable. */
function catalogGuard<T>(promise: Promise<T>): Promise<T> {
  return promise.catch((error: unknown) => {
    if (error instanceof CatalogValidationError) {
      throw fail(
        error.code === REPLACE_ERRORS.PRODUCT_NOT_IN_CATALOG ? 'NOT_FOUND' : 'BAD_REQUEST',
        error.code,
      );
    }
    throw error;
  });
}

function absoluteUrl(ctx: DesignerContext, url: string) {
  if (/^https?:\/\//i.test(url)) return url;
  return new URL(url, ctx.services.appUrl ?? 'http://localhost').toString();
}

const isStale = (r: RenderRow, now: Date) =>
  r.status === 'running' && now.getTime() - r.createdAt.getTime() > REPLACE_STALE_MS;

async function renderOut(ctx: DesignerContext, r: RenderRow | undefined) {
  if (!r) return null;
  const status: RenderStatus = isStale(r, ctx.services.now()) ? 'failed' : r.status;
  return {
    id: r.id,
    attempt: r.attempt,
    status,
    error: status === 'failed' ? ((r.error ?? 'timeout') as RenderErrorCode) : null,
    viewUrl:
      status === 'succeeded' && r.storageKey
        ? await ctx.services.spacePhotos.createReadUrl(r.storageKey, VIEW_URL_TTL_SECONDS)
        : null,
    width: r.width,
    height: r.height,
    savedAt: r.savedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
  };
}

async function latestRender(ctx: DesignerContext, sessionId: string) {
  const [r] = await ctx.services.db
    .select()
    .from(schema.finderRenders)
    .where(eq(schema.finderRenders.sessionId, sessionId))
    .orderBy(desc(schema.finderRenders.attempt))
    .limit(1);
  return r;
}

async function sessionOut(
  ctx: DesignerContext,
  session: SessionRow,
  product: Pick<CatalogProduct, 'id' | 'name' | 'sku' | 'manufacturer'>,
) {
  const premium = ctx.designer.premiumStatus === 'premium';
  return {
    sessionId: session.id,
    photoId: session.photoId,
    objectId: session.objectId,
    objectLabel: session.objectLabel,
    product: {
      id: product.id,
      name: product.name,
      sku: product.sku,
      manufacturer: product.manufacturer,
    },
    premium,
    regenerations: {
      used: session.regenerationsUsed,
      limit: premium ? null : FREE_REGENERATIONS_PER_SESSION,
      remaining: regenerationsRemaining(premium, session.regenerationsUsed),
    },
    render: await renderOut(ctx, await latestRender(ctx, session.id)),
  };
}

async function ownSession(ctx: DesignerContext, sessionId: string) {
  const [s] = await ctx.services.db
    .select()
    .from(schema.finderReplaceSessions)
    .where(
      and(
        eq(schema.finderReplaceSessions.id, sessionId),
        eq(schema.finderReplaceSessions.designerId, ctx.designer.id),
      ),
    )
    .limit(1);
  if (!s) throw fail('NOT_FOUND', REPLACE_ERRORS.SESSION_NOT_FOUND);
  return s;
}

/** Re-valida contra el catálogo en CADA generación (el producto pudo despublicarse). */
const productOf = (ctx: DesignerContext, s: SessionRow) =>
  catalogGuard(
    resolveCatalogProduct(ctx.services.db, {
      productId: s.productId,
      variantId: s.variantId,
      category: s.officeCategory,
    }),
  );

/**
 * Genera un render de la sesión: máscara + FLUX (vía ai-provider), composición con la foto
 * original y guardado en el bucket privado del diseñador. Si falla, el render queda `failed`
 * con su código y `refund` devuelve la regeneración consumida.
 */
async function generate(
  ctx: DesignerContext,
  session: SessionRow,
  product: CatalogProduct,
  options: { refundOnFailure: boolean },
) {
  const { db, now, spacePhotos, finderReplacer } = ctx.services;
  const designerId = ctx.designer.id;
  const previous = await latestRender(ctx, session.id);
  if (previous?.status === 'running' && !isStale(previous, now())) {
    throw fail('CONFLICT', REPLACE_ERRORS.RENDER_IN_PROGRESS);
  }
  if (previous && isStale(previous, now())) {
    await db
      .update(schema.finderRenders)
      .set({ status: 'failed', error: 'timeout', finishedAt: now() })
      .where(eq(schema.finderRenders.id, previous.id));
  }
  const attempt = previous ? previous.attempt + 1 : 0;
  // (session_id, attempt) es único: dos clics simultáneos no generan (ni cobran) dos veces.
  const [render] = await db
    .insert(schema.finderRenders)
    .values({ sessionId: session.id, designerId, attempt, status: 'running', createdAt: now() })
    .onConflictDoNothing()
    .returning();
  if (!render) throw fail('CONFLICT', REPLACE_ERRORS.RENDER_IN_PROGRESS);

  try {
    const [photo] = await db
      .select({ storageKey: schema.spacePhotos.storageKey })
      .from(schema.spacePhotos)
      .where(eq(schema.spacePhotos.id, session.photoId))
      .limit(1);
    const original = photo ? await spacePhotos.read(photo.storageKey) : null;
    if (!photo || !original) throw fail('NOT_FOUND', REPLACE_ERRORS.PHOTO_NOT_FOUND);
    const box = paddedBox(session.box);
    const photoUrl = absoluteUrl(
      ctx,
      await spacePhotos.createReadUrl(photo.storageKey, VIEW_URL_TTL_SECONDS),
    );
    const generated = await withReplaceTimeout(
      finderReplacer.generate({
        scope: { tenantId: product.tenantId, designerId },
        photoUrl,
        box,
        productImageUrl: product.imageUrl,
        productId: product.id,
        variantId: product.variantId,
        prompt: replacePromptContext({
          objectLabel: session.objectLabel,
          box: session.box,
          productName: product.name,
          dimensions: product.dimensions,
        }),
        attempt,
      }),
      finderReplacer.timeoutMs,
    );
    const composed = await composeReplacement({ original, generated: generated.bytes, box });
    const storageKey = `${designerId}/render-${render.id}.${EXTENSION_OF[composed.contentType]}`;
    await spacePhotos.put(storageKey, composed.bytes, composed.contentType);
    const [done] = await db
      .update(schema.finderRenders)
      .set({
        status: 'succeeded',
        storageKey,
        width: composed.width,
        height: composed.height,
        provider: finderReplacer.provider,
        costUsd: generated.costUsd.toFixed(4),
        finishedAt: now(),
      })
      .where(eq(schema.finderRenders.id, render.id))
      .returning();
    return done;
  } catch (error) {
    if (error instanceof TRPCError) {
      await db.delete(schema.finderRenders).where(eq(schema.finderRenders.id, render.id));
      throw error;
    }
    const [failed] = await db
      .update(schema.finderRenders)
      .set({
        status: 'failed',
        error: renderErrorCode(error),
        provider: finderReplacer.provider,
        finishedAt: now(),
      })
      .where(eq(schema.finderRenders.id, render.id))
      .returning();
    if (options.refundOnFailure) {
      // Una regeneración que falla no consume la bolsa del diseñador.
      await db
        .update(schema.finderReplaceSessions)
        .set({
          regenerationsUsed: sql`greatest(${schema.finderReplaceSessions.regenerationsUsed} - 1, 0)`,
        })
        .where(eq(schema.finderReplaceSessions.id, session.id));
    }
    return failed;
  }
}

/**
 * Finder Replace (Prompt 16): reemplaza un objeto de la foto por un producto DEL CATÁLOGO.
 *  - start: valida foto, objeto y producto (en la base), crea la sesión y genera el primer render.
 *  - regenerate: consume 1 regeneración (Free: máx. 3 por sesión) y genera otra variante.
 *  - save: pasa un render al histórico del proyecto. history: lo guardado en un proyecto.
 */
export const finderReplaceRouter = router({
  start: designerProcedure.input(replaceStartInputSchema).mutation(async ({ ctx, input }) => {
    const designerId = ctx.designer.id;
    const { db, now } = ctx.services;
    const [photo] = await db
      .select({
        id: schema.spacePhotos.id,
        status: schema.spacePhotos.status,
        detections: schema.spacePhotos.detections,
      })
      .from(schema.spacePhotos)
      .where(
        and(
          eq(schema.spacePhotos.id, input.photoId),
          eq(schema.spacePhotos.designerId, designerId),
        ),
      )
      .limit(1);
    if (photo?.status !== 'ready') throw fail('NOT_FOUND', REPLACE_ERRORS.PHOTO_NOT_FOUND);
    const object = (photo.detections as DetectedOfficeObject[]).find(
      (o) => o.id === input.objectId,
    );
    if (!object) throw fail('NOT_FOUND', REPLACE_ERRORS.OBJECT_NOT_FOUND);
    if (!object.category) throw fail('PRECONDITION_FAILED', REPLACE_ERRORS.NO_CATEGORY);

    // Regla de oro: el producto se valida contra la base ANTES de tocar la IA.
    const product = await catalogGuard(
      resolveCatalogProduct(db, {
        productId: input.productId,
        variantId: input.variantId ?? null,
        category: object.category,
      }),
    );

    await db
      .insert(schema.finderReplaceSessions)
      .values({
        designerId,
        photoId: photo.id,
        objectId: object.id,
        objectLabel: object.label,
        officeCategory: object.category,
        box: object.box,
        productId: product.id,
        variantId: product.variantId,
        createdAt: now(),
        updatedAt: now(),
      })
      .onConflictDoNothing();
    const [session] = await db
      .select()
      .from(schema.finderReplaceSessions)
      .where(
        and(
          eq(schema.finderReplaceSessions.designerId, designerId),
          eq(schema.finderReplaceSessions.photoId, photo.id),
          eq(schema.finderReplaceSessions.objectId, object.id),
          eq(schema.finderReplaceSessions.productId, product.id),
          product.variantId
            ? eq(schema.finderReplaceSessions.variantId, product.variantId)
            : sql`${schema.finderReplaceSessions.variantId} IS NULL`,
        ),
      )
      .limit(1);
    if (!session) throw new Error('No se pudo abrir la sesión de reemplazo');

    // Pedir otra vez el mismo reemplazo NO genera de nuevo (ni cobra): devuelve lo que hay.
    const last = await latestRender(ctx, session.id);
    const busy = last?.status === 'running' && !isStale(last, now());
    if (last?.status === 'succeeded' || busy) return sessionOut(ctx, session, product);

    await enforceRateLimits(ctx, [[FINDER_RATE_LIMITS.replacePerUser, designerId]]);
    await generate(ctx, session, product, { refundOnFailure: false });
    return sessionOut(ctx, session, product);
  }),

  /** Estado de la sesión (la UI lo consulta mientras un render está `running`). */
  get: designerProcedure.input(replaceSessionInputSchema).query(async ({ ctx, input }) => {
    const session = await ownSession(ctx, input.sessionId);
    const [p] = await ctx.services.db
      .select({
        id: schema.products.id,
        name: schema.products.name,
        sku: schema.products.sku,
        manufacturer: schema.tenants.name,
      })
      .from(schema.products)
      .innerJoin(schema.tenants, eq(schema.tenants.id, schema.products.tenantId))
      .where(eq(schema.products.id, session.productId))
      .limit(1);
    if (!p) throw fail('NOT_FOUND', REPLACE_ERRORS.PRODUCT_NOT_IN_CATALOG);
    return sessionOut(ctx, session, p);
  }),

  regenerate: designerProcedure
    .input(replaceSessionInputSchema)
    .mutation(async ({ ctx, input }) => {
      const session = await ownSession(ctx, input.sessionId);
      const product = await productOf(ctx, session);
      const last = await latestRender(ctx, session.id);
      if (last?.status === 'running' && !isStale(last, ctx.services.now())) {
        throw fail('CONFLICT', REPLACE_ERRORS.RENDER_IN_PROGRESS);
      }
      await enforceRateLimits(ctx, [[FINDER_RATE_LIMITS.replacePerUser, ctx.designer.id]]);

      // Sin ningún render exitoso en la sesión, "regenerar" es reintentar: no consume la bolsa.
      // (Una regeneración fallida ya se devolvió; la siguiente sí consume.)
      const [anySucceeded] = await ctx.services.db
        .select({ id: schema.finderRenders.id })
        .from(schema.finderRenders)
        .where(
          and(
            eq(schema.finderRenders.sessionId, session.id),
            eq(schema.finderRenders.status, 'succeeded'),
          ),
        )
        .limit(1);
      const consume = anySucceeded !== undefined;
      let current = session;
      if (consume) {
        const premium = ctx.designer.premiumStatus === 'premium';
        // Consumo atómico: el tope se verifica en el mismo UPDATE (sin carreras entre pestañas).
        const [updated] = await ctx.services.db
          .update(schema.finderReplaceSessions)
          .set({
            regenerationsUsed: sql`${schema.finderReplaceSessions.regenerationsUsed} + 1`,
            updatedAt: ctx.services.now(),
          })
          .where(
            and(
              eq(schema.finderReplaceSessions.id, session.id),
              premium
                ? sql`true`
                : sql`${schema.finderReplaceSessions.regenerationsUsed} < ${FREE_REGENERATIONS_PER_SESSION}`,
            ),
          )
          .returning();
        // Endpoint bloqueado: la UI abre el modal de Premium (se completa en el Prompt 20).
        if (!updated) throw fail('FORBIDDEN', REPLACE_ERRORS.REGENERATION_LIMIT);
        current = updated;
      }
      await generate(ctx, current, product, { refundOnFailure: consume });
      return sessionOut(ctx, await ownSession(ctx, session.id), product);
    }),

  /** "Guardar en el proyecto": el render pasa al histórico del diseñador (idempotente). */
  save: designerProcedure.input(renderIdInputSchema).mutation(async ({ ctx, input }) => {
    const [r] = await ctx.services.db
      .select()
      .from(schema.finderRenders)
      .where(
        and(
          eq(schema.finderRenders.id, input.renderId),
          eq(schema.finderRenders.designerId, ctx.designer.id),
        ),
      )
      .limit(1);
    if (r?.status !== 'succeeded') throw fail('NOT_FOUND', REPLACE_ERRORS.RENDER_NOT_FOUND);
    if (r.savedAt) return renderOut(ctx, r);
    const [saved] = await ctx.services.db
      .update(schema.finderRenders)
      .set({ savedAt: ctx.services.now() })
      .where(eq(schema.finderRenders.id, r.id))
      .returning();
    return renderOut(ctx, saved);
  }),

  /** Histórico del proyecto: renders guardados, del más reciente al más antiguo. */
  history: designerProcedure.input(replaceHistoryInputSchema).query(async ({ ctx, input }) => {
    const { finderRenders: r, finderReplaceSessions: s, spacePhotos: ph, products: p } = schema;
    const rows = await ctx.services.db
      .select({
        render: r,
        photoId: ph.id,
        productId: p.id,
        productName: p.name,
        productSku: p.sku,
      })
      .from(r)
      .innerJoin(s, eq(s.id, r.sessionId))
      .innerJoin(ph, eq(ph.id, s.photoId))
      .innerJoin(p, eq(p.id, s.productId))
      .where(
        and(
          eq(r.designerId, ctx.designer.id),
          eq(ph.projectId, input.projectId),
          isNotNull(r.savedAt),
        ),
      )
      .orderBy(desc(r.savedAt))
      .limit(100);
    return Promise.all(
      rows.map(async (row) => ({
        photoId: row.photoId,
        product: { id: row.productId, name: row.productName, sku: row.productSku },
        render: await renderOut(ctx, row.render),
      })),
    );
  }),
});
