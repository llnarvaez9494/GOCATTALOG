import { and, desc, eq, isNotNull, schema, sql } from '@gocattalog/db';
import {
  chatEditArea,
  chatEditInstruction,
  finderChatInputSchema,
  FREE_REGENERATIONS_PER_SESSION,
  paddedBox,
  parseChatInstruction,
  pickRemovalTarget,
  regenerationsRemaining,
  renderIdInputSchema,
  REPLACE_STALE_MS,
  replaceHistoryInputSchema,
  replacePromptContext,
  replaceSessionInputSchema,
  replaceStartInputSchema,
  type ChatParams,
  type DetectedOfficeObject,
  type NormalizedBox,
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
type ChatRow = typeof schema.finderChatMessages.$inferSelect;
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
    kind: r.kind,
  };
}

const chatOut = (m: ChatRow) => ({
  id: m.id,
  message: m.message,
  intent: m.intent as ChatParams['intent'] | null,
  params: m.params as ChatParams | null,
  outcome: m.outcome,
  reason: m.reason,
  renderId: m.renderId,
  createdAt: m.createdAt.toISOString(),
});

/** Última imagen buena de la sesión: la base sobre la que edita el chat. */
async function latestSucceeded(ctx: DesignerContext, sessionId: string) {
  const [r] = await ctx.services.db
    .select()
    .from(schema.finderRenders)
    .where(
      and(
        eq(schema.finderRenders.sessionId, sessionId),
        eq(schema.finderRenders.status, 'succeeded'),
      ),
    )
    .orderBy(desc(schema.finderRenders.attempt))
    .limit(1);
  return r;
}

/** Devuelve 1 regeneración (generación fallida o que no llegó a empezar). */
async function refund(ctx: DesignerContext, sessionId: string) {
  await ctx.services.db
    .update(schema.finderReplaceSessions)
    .set({
      regenerationsUsed: sql`greatest(${schema.finderReplaceSessions.regenerationsUsed} - 1, 0)`,
    })
    .where(eq(schema.finderReplaceSessions.id, sessionId));
}

/**
 * Consumo ATÓMICO de 1 regeneración: el tope Free se verifica en el mismo UPDATE (contador en
 * la base, sin carreras entre pestañas ni mensajes simultáneos). null = bolsa agotada.
 */
async function consumeRegeneration(ctx: DesignerContext, sessionId: string) {
  const premium = ctx.designer.premiumStatus === 'premium';
  const [updated] = await ctx.services.db
    .update(schema.finderReplaceSessions)
    .set({
      regenerationsUsed: sql`${schema.finderReplaceSessions.regenerationsUsed} + 1`,
      updatedAt: ctx.services.now(),
    })
    .where(
      and(
        eq(schema.finderReplaceSessions.id, sessionId),
        premium
          ? sql`true`
          : sql`${schema.finderReplaceSessions.regenerationsUsed} < ${FREE_REGENERATIONS_PER_SESSION}`,
      ),
    )
    .returning();
  return updated ?? null;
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
/** Qué genera: un reemplazo sobre la foto original o una edición de chat sobre la imagen actual. */
type GenerateJob =
  | { kind: 'replace' }
  | {
      kind: 'chat';
      /** Render (succeeded) sobre el que se edita. */
      base: RenderRow;
      /** Zona que la IA puede cambiar (con margen) y caja del objeto después de la edición. */
      area: NormalizedBox;
      nextBox: NormalizedBox;
      instruction: string;
    };

async function generate(
  ctx: DesignerContext,
  session: SessionRow,
  product: CatalogProduct,
  options: { refundOnFailure: boolean; job?: GenerateJob },
) {
  const job: GenerateJob = options.job ?? { kind: 'replace' };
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
    .values({
      sessionId: session.id,
      designerId,
      attempt,
      status: 'running',
      kind: job.kind,
      box: job.kind === 'chat' ? job.nextBox : null,
      createdAt: now(),
    })
    .onConflictDoNothing()
    .returning();
  if (!render) throw fail('CONFLICT', REPLACE_ERRORS.RENDER_IN_PROGRESS);

  try {
    // Base: la foto original (reemplazo) o la imagen actual del reemplazo (chat).
    let baseKey: string | null = null;
    if (job.kind === 'chat') baseKey = job.base.storageKey;
    else {
      const [photo] = await db
        .select({ storageKey: schema.spacePhotos.storageKey })
        .from(schema.spacePhotos)
        .where(eq(schema.spacePhotos.id, session.photoId))
        .limit(1);
      baseKey = photo?.storageKey ?? null;
    }
    const original = baseKey ? await spacePhotos.read(baseKey) : null;
    if (!baseKey || !original) throw fail('NOT_FOUND', REPLACE_ERRORS.PHOTO_NOT_FOUND);
    const box = job.kind === 'chat' ? job.area : paddedBox(session.box);
    const imageUrl = absoluteUrl(
      ctx,
      await spacePhotos.createReadUrl(baseKey, VIEW_URL_TTL_SECONDS),
    );
    const scope = { tenantId: product.tenantId, designerId };
    const generated = await withReplaceTimeout(
      job.kind === 'chat'
        ? finderReplacer.chatEdit({
            scope,
            imageUrl,
            area: box,
            instruction: job.instruction,
            productId: product.id,
            variantId: product.variantId,
          })
        : finderReplacer.generate({
            scope,
            photoUrl: imageUrl,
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
    // Una regeneración (o edición de chat) que falla no consume la bolsa del diseñador.
    if (options.refundOnFailure) await refund(ctx, session.id);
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
        const updated = await consumeRegeneration(ctx, session.id);
        // Endpoint bloqueado: la UI abre el modal de Premium (se completa en el Prompt 20).
        if (!updated) throw fail('FORBIDDEN', REPLACE_ERRORS.REGENERATION_LIMIT);
        current = updated;
      }
      try {
        await generate(ctx, current, product, { refundOnFailure: consume });
      } catch (error) {
        // No llegó a generar (otro render en curso, foto borrada…): se devuelve lo consumido.
        if (consume) await refund(ctx, session.id);
        throw error;
      }
      return sessionOut(ctx, await ownSession(ctx, session.id), product);
    }),

  /**
   * Chat IA acotado (Prompt 18). El servidor interpreta la instrucción con reglas fijas y solo
   * acepta 5 intenciones (color/tela, tamaño, quitar objeto, otra opción, posición):
   *  - fuera del set / vacía / dos cambios / sin dato → `rejected`: sin IA y sin consumo;
   *  - "otra opción" → `navigate`: la UI vuelve a los resultados del Finder (sin IA);
   *  - quitar un objeto que no está en la foto → `not_found` (sin IA);
   *  - el resto consume 1 regeneración (atómico) y llama a ai-provider.chatEdit con una
   *    instrucción armada por plantilla y la máscara de la zona; si falla, se devuelve.
   */
  chat: designerProcedure.input(finderChatInputSchema).mutation(async ({ ctx, input }) => {
    const session = await ownSession(ctx, input.sessionId);
    const { db, now } = ctx.services;
    const designerId = ctx.designer.id;
    await enforceRateLimits(ctx, [[FINDER_RATE_LIMITS.chatPerUser, designerId]]);
    const message = input.message.trim();
    const record = async (values: {
      outcome: ChatRow['outcome'];
      intent?: string | null;
      params?: unknown;
      reason?: string | null;
      renderId?: string | null;
    }) => {
      const [row] = await db
        .insert(schema.finderChatMessages)
        .values({
          sessionId: session.id,
          designerId,
          message,
          intent: values.intent ?? null,
          params: values.params ?? null,
          outcome: values.outcome,
          reason: values.reason ?? null,
          renderId: values.renderId ?? null,
          createdAt: now(),
        })
        .returning();
      if (!row) throw new Error('No se pudo guardar el mensaje');
      return chatOut(row);
    };
    const reply = async (msg: ReturnType<typeof chatOut>, product?: CatalogProduct) => {
      const p = product ?? (await productOf(ctx, session));
      return {
        message: msg,
        action: msg.outcome === 'navigate' ? ('back_to_results' as const) : null,
        session: await sessionOut(ctx, await ownSession(ctx, session.id), p),
      };
    };

    const parsed = parseChatInstruction(message);
    if (!parsed.ok) return reply(await record({ outcome: 'rejected', reason: parsed.reason }));
    const params = parsed.params;
    if (params.intent === 'other_option') {
      return reply(await record({ outcome: 'navigate', intent: params.intent, params }));
    }

    const product = await productOf(ctx, session);
    const base = await latestSucceeded(ctx, session.id);
    if (!base) throw fail('PRECONDITION_FAILED', REPLACE_ERRORS.RENDER_NOT_FOUND);
    const last = await latestRender(ctx, session.id);
    if (last?.status === 'running' && !isStale(last, now())) {
      throw fail('CONFLICT', REPLACE_ERRORS.RENDER_IN_PROGRESS);
    }

    // Dónde está hoy el objeto (pudo moverse o cambiar de tamaño por chat).
    const current = base.box ?? session.box;
    let area: NormalizedBox;
    let nextBox: NormalizedBox;
    let removeLabel: string | undefined;
    if (params.intent === 'remove_object') {
      const [photo] = await db
        .select({ detections: schema.spacePhotos.detections })
        .from(schema.spacePhotos)
        .where(eq(schema.spacePhotos.id, session.photoId))
        .limit(1);
      const target = pickRemovalTarget(
        params.target,
        { objectId: session.objectId, category: session.officeCategory, box: current },
        (photo?.detections ?? []) as DetectedOfficeObject[],
      );
      if (!target) {
        return reply(
          await record({
            outcome: 'not_found',
            intent: params.intent,
            params,
            reason: 'target_not_found',
          }),
          product,
        );
      }
      area = target.kind === 'self' ? current : target.object.box;
      nextBox = current;
      if (target.kind === 'other') removeLabel = target.object.label;
    } else {
      ({ area, nextBox } = chatEditArea(params, current));
    }

    await enforceRateLimits(ctx, [[FINDER_RATE_LIMITS.replacePerUser, designerId]]);
    const updated = await consumeRegeneration(ctx, session.id);
    // Bolsa agotada: el chat se bloquea y la UI muestra el aviso de Premium (Prompt 20).
    if (!updated) throw fail('FORBIDDEN', REPLACE_ERRORS.REGENERATION_LIMIT);
    let render: RenderRow | undefined;
    try {
      render = await generate(ctx, updated, product, {
        refundOnFailure: true,
        job: {
          kind: 'chat',
          base,
          area: paddedBox(area),
          nextBox,
          instruction: chatEditInstruction(params, {
            productName: product.name,
            objectLabel: session.objectLabel,
            ...(removeLabel ? { removeLabel } : {}),
          }),
        },
      });
    } catch (error) {
      await refund(ctx, session.id);
      throw error;
    }
    const applied = render?.status === 'succeeded';
    return reply(
      await record({
        outcome: applied ? 'applied' : 'failed',
        intent: params.intent,
        params,
        reason: applied ? null : (render?.error ?? 'provider'),
        renderId: render?.id ?? null,
      }),
      product,
    );
  }),

  /** Conversación del chat de una sesión (más antiguo primero). */
  chatHistory: designerProcedure.input(replaceSessionInputSchema).query(async ({ ctx, input }) => {
    const session = await ownSession(ctx, input.sessionId);
    const rows = await ctx.services.db
      .select()
      .from(schema.finderChatMessages)
      .where(eq(schema.finderChatMessages.sessionId, session.id))
      .orderBy(schema.finderChatMessages.createdAt)
      .limit(200);
    return rows.map(chatOut);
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
