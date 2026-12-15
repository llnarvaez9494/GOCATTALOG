import { randomBytes } from 'node:crypto';

import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  or,
  schema,
  sql,
  type AppDatabase,
} from '@gocattalog/db';
import {
  addPinInputSchema,
  BOARD_ERRORS,
  BOARD_PUBLIC_URL_TTL_SECONDS,
  boardIdInputSchema,
  boardImageIdInputSchema,
  createBoardImageUploadInputSchema,
  createBoardInputSchema,
  createSectionInputSchema,
  MAX_BOARDS_PER_DESIGNER,
  MAX_PINS_PER_BOARD,
  MAX_SECTIONS_PER_BOARD,
  movePinInputSchema,
  movePinOrder,
  pinIdInputSchema,
  publicBoardInputSchema,
  publicBoardSchema,
  publicLikeInputSchema,
  renameSectionInputSchema,
  reorderPinsInputSchema,
  reorderSectionsInputSchema,
  searchBoardProductsInputSchema,
  sectionIdInputSchema,
  setCoverInputSchema,
  setVisibilityInputSchema,
  SPACE_PHOTO_MAX_BYTES,
  updateBoardInputSchema,
  updatePinInputSchema,
  type BoardPinType,
  type PhotoUploadIntent,
  type PublicBoard,
  type SpacePhoto,
  type SpacePhotoContentType,
} from '@gocattalog/domain';
import { TRPCError } from '@trpc/server';
import sharp from 'sharp';

import { EXTENSION_OF, sniffImageType } from '../assets';
import { isActiveDesignerStatus } from '../policy';
import { pseudonymize } from '../pseudonym';
import { BOARD_RATE_LIMITS } from '../rate-limit';
import { VIEW_URL_TTL_SECONDS } from '../space-photos-storage';
import {
  designerProcedure,
  enforceRateLimits,
  publicProcedure,
  router,
  type Context,
} from '../trpc';
import { PUBLISHED_PRODUCT_STATUS } from './catalog';

type Tx = Parameters<Parameters<AppDatabase['transaction']>[0]>[0];
type BoardRow = typeof schema.boards.$inferSelect;

const { boards, boardSections, boardPins, boardImages, boardPinLikes } = schema;

const notFound = (message: string) => new TRPCError({ code: 'NOT_FOUND', message });

/** Enlace de presentación: 24 bytes aleatorios (32 caracteres base64url), no adivinable. */
export const newShareToken = () => randomBytes(24).toString('base64url');
export const sharePathOf = (token: string) => `/board/${token}`;

async function ownBoard(ctx: Context, designerId: string, boardId: string) {
  const [board] = await ctx.services.db
    .select()
    .from(boards)
    .where(and(eq(boards.id, boardId), eq(boards.designerId, designerId)));
  if (!board) throw notFound(BOARD_ERRORS.BOARD_NOT_FOUND);
  return board;
}

async function ownSection(ctx: Context, designerId: string, sectionId: string) {
  const [row] = await ctx.services.db
    .select({ section: boardSections })
    .from(boardSections)
    .innerJoin(boards, eq(boards.id, boardSections.boardId))
    .where(and(eq(boardSections.id, sectionId), eq(boards.designerId, designerId)));
  if (!row) throw notFound(BOARD_ERRORS.SECTION_NOT_FOUND);
  return row.section;
}

async function ownPin(ctx: Context, designerId: string, pinId: string) {
  const [row] = await ctx.services.db
    .select({ pin: boardPins })
    .from(boardPins)
    .innerJoin(boards, eq(boards.id, boardPins.boardId))
    .where(and(eq(boardPins.id, pinId), eq(boards.designerId, designerId)));
  if (!row) throw notFound(BOARD_ERRORS.PIN_NOT_FOUND);
  return row.pin;
}

/** La sección (si hay) tiene que ser del mismo tablero. */
async function sectionOfBoard(ctx: Context, boardId: string, sectionId: string | null | undefined) {
  if (!sectionId) return null;
  const [section] = await ctx.services.db
    .select({ id: boardSections.id })
    .from(boardSections)
    .where(and(eq(boardSections.id, sectionId), eq(boardSections.boardId, boardId)));
  if (!section) throw notFound(BOARD_ERRORS.SECTION_NOT_FOUND);
  return section.id;
}

const sectionFilter = (sectionId: string | null) =>
  sectionId ? eq(boardPins.sectionId, sectionId) : isNull(boardPins.sectionId);

/** Ids de los pines de una sección del tablero, en orden. */
async function sectionPinIds(db: AppDatabase | Tx, boardId: string, sectionId: string | null) {
  const rows = await db
    .select({ id: boardPins.id })
    .from(boardPins)
    .where(and(eq(boardPins.boardId, boardId), sectionFilter(sectionId)))
    .orderBy(asc(boardPins.sortOrder), asc(boardPins.createdAt), asc(boardPins.id));
  return rows.map((r) => r.id);
}

/** Deja la sección con orden denso 0..n-1 según `ids` (y la sección indicada). */
async function writeOrder(tx: Tx, ids: readonly string[], sectionId: string | null) {
  for (const [index, id] of ids.entries()) {
    await tx.update(boardPins).set({ sortOrder: index, sectionId }).where(eq(boardPins.id, id));
  }
}

async function touch(db: AppDatabase | Tx, ctx: Context, boardId: string) {
  await db.update(boards).set({ updatedAt: ctx.services.now() }).where(eq(boards.id, boardId));
}

const published = and(
  eq(schema.products.status, PUBLISHED_PRODUCT_STATUS),
  isNull(schema.products.deletedAt),
);

/**
 * Producto que el diseñador puede guardar (misma visibilidad que la ficha: publicado y no
 * borrado) y la foto PÚBLICA del catálogo que queda en el pin: la de la variante elegida, si
 * no la principal, si no la primera variante disponible con foto.
 */
async function catalogProductForPin(
  ctx: Context,
  productId: string,
  variantId: string | undefined,
) {
  const { products, productVariants } = schema;
  const [p] = await ctx.services.db
    .select({ id: products.id, mainImageUrl: products.mainImageUrl })
    .from(products)
    .where(and(eq(products.id, productId), published))
    .limit(1);
  if (!p) throw notFound(BOARD_ERRORS.PRODUCT_NOT_AVAILABLE);
  const variants = await ctx.services.db
    .select({
      id: productVariants.id,
      imageUrl: productVariants.imageUrl,
      available: productVariants.available,
    })
    .from(productVariants)
    .where(eq(productVariants.productId, p.id))
    .orderBy(asc(productVariants.createdAt));
  let variant: (typeof variants)[number] | undefined;
  if (variantId) {
    variant = variants.find((v) => v.id === variantId);
    if (!variant) throw notFound(BOARD_ERRORS.PRODUCT_NOT_AVAILABLE);
  }
  const imageUrl =
    variant?.imageUrl ??
    p.mainImageUrl ??
    variants.find((v) => v.available && v.imageUrl)?.imageUrl ??
    null;
  if (!imageUrl) {
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: BOARD_ERRORS.PRODUCT_WITHOUT_IMAGE,
    });
  }
  return { productId: p.id, variantId: variant?.id ?? null, imageUrl };
}

/** Pines del tablero con lo necesario para mostrarlos (la imagen privada se firma aparte). */
async function loadPins(ctx: Context, boardId: string) {
  const { products } = schema;
  return ctx.services.db
    .select({
      id: boardPins.id,
      sectionId: boardPins.sectionId,
      type: boardPins.type,
      productId: boardPins.productId,
      variantId: boardPins.variantId,
      renderId: boardPins.renderId,
      imageId: boardPins.imageId,
      imageUrl: boardPins.imageUrl,
      notes: boardPins.notes,
      sortOrder: boardPins.sortOrder,
      productName: products.name,
      productAvailable: sql<boolean>`(${products.id} IS NOT NULL AND ${products.status} = ${PUBLISHED_PRODUCT_STATUS} AND ${products.deletedAt} IS NULL)`,
      renderKey: schema.finderRenders.storageKey,
      renderWidth: schema.finderRenders.width,
      renderHeight: schema.finderRenders.height,
      imageKey: boardImages.storageKey,
      imageWidth: boardImages.width,
      imageHeight: boardImages.height,
      likes: sql<number>`(SELECT count(*)::int FROM ${boardPinLikes} WHERE ${boardPinLikes.pinId} = ${boardPins.id})`,
    })
    .from(boardPins)
    .leftJoin(products, eq(products.id, boardPins.productId))
    .leftJoin(schema.finderRenders, eq(schema.finderRenders.id, boardPins.renderId))
    .leftJoin(boardImages, eq(boardImages.id, boardPins.imageId))
    .where(eq(boardPins.boardId, boardId))
    .orderBy(asc(boardPins.sortOrder), asc(boardPins.createdAt), asc(boardPins.id));
}
type LoadedPin = Awaited<ReturnType<typeof loadPins>>[number];

async function pinImage(ctx: Context, pin: LoadedPin, ttl: number) {
  const key = pin.type === 'ai_generation' ? pin.renderKey : pin.imageKey;
  if (pin.type === 'product') {
    return { imageUrl: pin.imageUrl ?? '', width: null, height: null };
  }
  return {
    imageUrl: key ? await ctx.services.spacePhotos.createReadUrl(key, ttl) : '',
    width: (pin.type === 'ai_generation' ? pin.renderWidth : pin.imageWidth) ?? null,
    height: (pin.type === 'ai_generation' ? pin.renderHeight : pin.imageHeight) ?? null,
  };
}

async function loadSections(ctx: Context, boardId: string) {
  return ctx.services.db
    .select({ id: boardSections.id, name: boardSections.name })
    .from(boardSections)
    .where(eq(boardSections.boardId, boardId))
    .orderBy(asc(boardSections.sortOrder), asc(boardSections.createdAt));
}

const boardOut = (b: BoardRow) => ({
  id: b.id,
  name: b.name,
  description: b.description,
  isPublic: b.isPublic,
  sharePath: sharePathOf(b.shareToken),
  coverPinId: b.coverPinId,
  createdAt: b.createdAt.toISOString(),
  updatedAt: b.updatedAt.toISOString(),
});

/** Vista del diseñador: el tablero completo (sin precios: los ve en la ficha del producto). */
async function boardView(ctx: Context, board: BoardRow) {
  const [sections, pins] = await Promise.all([
    loadSections(ctx, board.id),
    loadPins(ctx, board.id),
  ]);
  return {
    board: boardOut(board),
    sections,
    pins: await Promise.all(
      pins.map(async (p) => ({
        id: p.id,
        sectionId: p.sectionId,
        type: p.type,
        productId: p.productId,
        variantId: p.variantId,
        renderId: p.renderId,
        title: p.type === 'product' ? p.productName : null,
        notes: p.notes,
        available: p.type !== 'product' || p.productAvailable,
        likes: p.likes,
        ...(await pinImage(ctx, p, VIEW_URL_TTL_SECONDS)),
      })),
    ),
  };
}

/** Reprocesa la imagen subida: corrige la orientación, limita a 2560 px y QUITA EXIF/GPS. */
async function normalizeBoardImage(bytes: Uint8Array, type: SpacePhotoContentType) {
  let img = sharp(bytes, { limitInputPixels: 40_000_000 })
    .rotate()
    .resize(2560, 2560, { fit: 'inside', withoutEnlargement: true });
  img =
    type === 'image/png'
      ? img.png()
      : type === 'image/webp'
        ? img.webp({ quality: 88 })
        : img.jpeg({ quality: 88, mozjpeg: true });
  const { data, info } = await img.toBuffer({ resolveWithObject: true });
  return { bytes: new Uint8Array(data), width: info.width, height: info.height };
}

const imageOut = async (
  ctx: Context,
  row: typeof schema.boardImages.$inferSelect,
): Promise<SpacePhoto> => ({
  id: row.id,
  projectId: row.boardId,
  contentType: row.contentType as SpacePhotoContentType,
  sizeBytes: row.sizeBytes ?? 0,
  width: row.width,
  height: row.height,
  viewUrl: await ctx.services.spacePhotos.createReadUrl(row.storageKey, VIEW_URL_TTL_SECONDS),
});

const likeHash = (ctx: Context, viewerId: string) =>
  pseudonymize(ctx.services.hashSecret, 'board-like', viewerId);

async function publicBoardByToken(ctx: Context, token: string) {
  const [board] = await ctx.services.db
    .select()
    .from(boards)
    .where(and(eq(boards.shareToken, token), eq(boards.isPublic, true)));
  // Privado, inexistente o enlace regenerado: la misma respuesta (no se revela que existe).
  if (!board) throw notFound(BOARD_ERRORS.BOARD_NOT_FOUND);
  return board;
}

/**
 * Project Boards (Prompt 19). Todo lo del diseñador va filtrado por su id (lo de otro
 * diseñador responde NOT_FOUND). `publicView` / `publicLike` son SIN sesión: solo con el
 * enlace de un tablero público, y devuelven un contrato explícito SIN precios ni márgenes.
 */
export const boardsRouter = router({
  list: designerProcedure.query(async ({ ctx }) => {
    const rows = await ctx.services.db
      .select()
      .from(boards)
      .where(eq(boards.designerId, ctx.designer.id))
      .orderBy(desc(boards.updatedAt));
    if (rows.length === 0) return [];
    const ids = rows.map((b) => b.id);
    // Pines en el orden en que se muestran: secciones en su orden y luego "sin sección".
    const pins = await ctx.services.db
      .select({
        id: boardPins.id,
        boardId: boardPins.boardId,
        type: boardPins.type,
        imageUrl: boardPins.imageUrl,
        renderKey: schema.finderRenders.storageKey,
        imageKey: boardImages.storageKey,
      })
      .from(boardPins)
      .leftJoin(boardSections, eq(boardSections.id, boardPins.sectionId))
      .leftJoin(schema.finderRenders, eq(schema.finderRenders.id, boardPins.renderId))
      .leftJoin(boardImages, eq(boardImages.id, boardPins.imageId))
      .where(inArray(boardPins.boardId, ids))
      .orderBy(
        sql`${boardSections.sortOrder} ASC NULLS LAST`,
        asc(boardPins.sortOrder),
        asc(boardPins.createdAt),
      );
    return Promise.all(
      rows.map(async (b) => {
        const own = pins.filter((p) => p.boardId === b.id);
        const cover = own.find((p) => p.id === b.coverPinId) ?? own[0];
        const key = cover?.type === 'ai_generation' ? cover.renderKey : cover?.imageKey;
        const coverUrl = !cover
          ? null
          : cover.type === 'product'
            ? cover.imageUrl
            : key
              ? await ctx.services.spacePhotos.createReadUrl(key, VIEW_URL_TTL_SECONDS)
              : null;
        return { ...boardOut(b), pinCount: own.length, coverUrl };
      }),
    );
  }),

  create: designerProcedure.input(createBoardInputSchema).mutation(async ({ ctx, input }) => {
    const designerId = ctx.designer.id;
    await enforceRateLimits(ctx, [[BOARD_RATE_LIMITS.createPerUser, designerId]]);
    const [{ n } = { n: 0 }] = await ctx.services.db
      .select({ n: sql<number>`count(*)::int` })
      .from(boards)
      .where(eq(boards.designerId, designerId));
    if (n >= MAX_BOARDS_PER_DESIGNER) {
      throw new TRPCError({ code: 'FORBIDDEN', message: BOARD_ERRORS.LIMIT_REACHED });
    }
    const [board] = await ctx.services.db
      .insert(boards)
      .values({
        designerId,
        name: input.name,
        description: input.description || null,
        isPublic: input.isPublic,
        shareToken: newShareToken(),
      })
      .returning();
    if (!board) throw new Error('No se pudo crear el tablero');
    return boardOut(board);
  }),

  get: designerProcedure.input(boardIdInputSchema).query(async ({ ctx, input }) => {
    return boardView(ctx, await ownBoard(ctx, ctx.designer.id, input.boardId));
  }),

  update: designerProcedure.input(updateBoardInputSchema).mutation(async ({ ctx, input }) => {
    await ownBoard(ctx, ctx.designer.id, input.boardId);
    const [board] = await ctx.services.db
      .update(boards)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description || null } : {}),
        updatedAt: ctx.services.now(),
      })
      .where(eq(boards.id, input.boardId))
      .returning();
    if (!board) throw notFound(BOARD_ERRORS.BOARD_NOT_FOUND);
    return boardOut(board);
  }),

  delete: designerProcedure.input(boardIdInputSchema).mutation(async ({ ctx, input }) => {
    await ownBoard(ctx, ctx.designer.id, input.boardId);
    const keys = await ctx.services.db
      .select({ key: boardImages.storageKey })
      .from(boardImages)
      .where(eq(boardImages.boardId, input.boardId));
    await ctx.services.db.delete(boards).where(eq(boards.id, input.boardId));
    // Los archivos subidos se borran después (si falla, quedan huérfanos, no rompe nada).
    // Las imágenes de la IA son del Finder: no se tocan.
    await Promise.allSettled(keys.map(({ key }) => ctx.services.spacePhotos.remove(key)));
    return { deleted: true };
  }),

  setVisibility: designerProcedure
    .input(setVisibilityInputSchema)
    .mutation(async ({ ctx, input }) => {
      await ownBoard(ctx, ctx.designer.id, input.boardId);
      const [board] = await ctx.services.db
        .update(boards)
        .set({ isPublic: input.isPublic, updatedAt: ctx.services.now() })
        .where(eq(boards.id, input.boardId))
        .returning();
      if (!board) throw notFound(BOARD_ERRORS.BOARD_NOT_FOUND);
      return boardOut(board);
    }),

  /** Nuevo enlace: el anterior deja de funcionar. */
  regenerateShareLink: designerProcedure
    .input(boardIdInputSchema)
    .mutation(async ({ ctx, input }) => {
      await ownBoard(ctx, ctx.designer.id, input.boardId);
      const [board] = await ctx.services.db
        .update(boards)
        .set({ shareToken: newShareToken(), updatedAt: ctx.services.now() })
        .where(eq(boards.id, input.boardId))
        .returning();
      if (!board) throw notFound(BOARD_ERRORS.BOARD_NOT_FOUND);
      return boardOut(board);
    }),

  setCover: designerProcedure.input(setCoverInputSchema).mutation(async ({ ctx, input }) => {
    await ownBoard(ctx, ctx.designer.id, input.boardId);
    if (input.pinId) {
      const pin = await ownPin(ctx, ctx.designer.id, input.pinId);
      if (pin.boardId !== input.boardId) throw notFound(BOARD_ERRORS.PIN_NOT_FOUND);
    }
    const [board] = await ctx.services.db
      .update(boards)
      .set({ coverPinId: input.pinId, updatedAt: ctx.services.now() })
      .where(eq(boards.id, input.boardId))
      .returning();
    if (!board) throw notFound(BOARD_ERRORS.BOARD_NOT_FOUND);
    return boardOut(board);
  }),

  createSection: designerProcedure
    .input(createSectionInputSchema)
    .mutation(async ({ ctx, input }) => {
      await ownBoard(ctx, ctx.designer.id, input.boardId);
      await enforceRateLimits(ctx, [[BOARD_RATE_LIMITS.writePerUser, ctx.designer.id]]);
      const [{ n, max } = { n: 0, max: -1 }] = await ctx.services.db
        .select({
          n: sql<number>`count(*)::int`,
          max: sql<number>`coalesce(max(${boardSections.sortOrder}), -1)::int`,
        })
        .from(boardSections)
        .where(eq(boardSections.boardId, input.boardId));
      if (n >= MAX_SECTIONS_PER_BOARD) {
        throw new TRPCError({ code: 'FORBIDDEN', message: BOARD_ERRORS.LIMIT_REACHED });
      }
      const [section] = await ctx.services.db
        .insert(boardSections)
        .values({ boardId: input.boardId, name: input.name, sortOrder: max + 1 })
        .returning({ id: boardSections.id, name: boardSections.name });
      await touch(ctx.services.db, ctx, input.boardId);
      if (!section) throw new Error('No se pudo crear la sección');
      return section;
    }),

  renameSection: designerProcedure
    .input(renameSectionInputSchema)
    .mutation(async ({ ctx, input }) => {
      const section = await ownSection(ctx, ctx.designer.id, input.sectionId);
      await ctx.services.db
        .update(boardSections)
        .set({ name: input.name })
        .where(eq(boardSections.id, section.id));
      return { id: section.id, name: input.name };
    }),

  /** Borra la sección; sus pines pasan al final de "sin sección" (no se pierden). */
  deleteSection: designerProcedure.input(sectionIdInputSchema).mutation(async ({ ctx, input }) => {
    const section = await ownSection(ctx, ctx.designer.id, input.sectionId);
    await ctx.services.db.transaction(async (tx) => {
      const moving = await sectionPinIds(tx, section.boardId, section.id);
      const loose = await sectionPinIds(tx, section.boardId, null);
      await writeOrder(tx, [...loose, ...moving], null);
      await tx.delete(boardSections).where(eq(boardSections.id, section.id));
      const rest = await tx
        .select({ id: boardSections.id })
        .from(boardSections)
        .where(eq(boardSections.boardId, section.boardId))
        .orderBy(asc(boardSections.sortOrder), asc(boardSections.createdAt));
      for (const [index, s] of rest.entries()) {
        await tx.update(boardSections).set({ sortOrder: index }).where(eq(boardSections.id, s.id));
      }
      await touch(tx, ctx, section.boardId);
    });
    return { deleted: true };
  }),

  reorderSections: designerProcedure
    .input(reorderSectionsInputSchema)
    .mutation(async ({ ctx, input }) => {
      await ownBoard(ctx, ctx.designer.id, input.boardId);
      await ctx.services.db.transaction(async (tx) => {
        const current = await tx
          .select({ id: boardSections.id })
          .from(boardSections)
          .where(eq(boardSections.boardId, input.boardId));
        const known = new Set(current.map((s) => s.id));
        if (
          known.size !== input.sectionIds.length ||
          input.sectionIds.some((id) => !known.has(id))
        ) {
          throw new TRPCError({ code: 'CONFLICT', message: BOARD_ERRORS.ORDER_STALE });
        }
        for (const [index, id] of input.sectionIds.entries()) {
          await tx.update(boardSections).set({ sortOrder: index }).where(eq(boardSections.id, id));
        }
      });
      return { ok: true };
    }),

  /** Buscador del catálogo para "Añadir pin": publicado y visible para el diseñador, sin precios. */
  searchProducts: designerProcedure
    .input(searchBoardProductsInputSchema)
    .query(async ({ ctx, input }) => {
      if (!isActiveDesignerStatus(ctx.designer.status)) return [];
      await enforceRateLimits(ctx, [[BOARD_RATE_LIMITS.searchPerUser, ctx.designer.id]]);
      const { products, productVariants, tenants } = schema;
      const q = input.query.replace(/[\\%_]/g, (c) => `\\${c}`);
      const like = `%${q}%`;
      const rows = await ctx.services.db
        .select({
          id: products.id,
          name: products.name,
          sku: products.sku,
          manufacturer: tenants.name,
          imageUrl: sql<
            string | null
          >`coalesce(${products.mainImageUrl}, (SELECT ${productVariants.imageUrl} FROM ${productVariants} WHERE ${productVariants.productId} = ${products.id} AND ${productVariants.imageUrl} IS NOT NULL ORDER BY ${productVariants.available} DESC, ${productVariants.createdAt} LIMIT 1))`,
        })
        .from(products)
        .innerJoin(tenants, eq(tenants.id, products.tenantId))
        .where(
          and(
            published,
            q
              ? or(ilike(products.name, like), ilike(products.sku, like), ilike(tenants.name, like))
              : undefined,
          ),
        )
        .orderBy(asc(products.name))
        .limit(input.limit ?? 24);
      return rows.filter((r): r is typeof r & { imageUrl: string } => r.imageUrl !== null);
    }),

  /** Imágenes guardadas del Finder (histórico de "Guardar en el proyecto") para fijarlas. */
  aiImages: designerProcedure.query(async ({ ctx }) => {
    const { finderRenders, finderReplaceSessions, products } = schema;
    const rows = await ctx.services.db
      .select({
        id: finderRenders.id,
        storageKey: finderRenders.storageKey,
        width: finderRenders.width,
        height: finderRenders.height,
        savedAt: finderRenders.savedAt,
        productName: products.name,
      })
      .from(finderRenders)
      .innerJoin(finderReplaceSessions, eq(finderReplaceSessions.id, finderRenders.sessionId))
      .innerJoin(products, eq(products.id, finderReplaceSessions.productId))
      .where(
        and(
          eq(finderRenders.designerId, ctx.designer.id),
          eq(finderRenders.status, 'succeeded'),
          isNotNull(finderRenders.savedAt),
          isNotNull(finderRenders.storageKey),
        ),
      )
      .orderBy(desc(finderRenders.savedAt))
      .limit(60);
    return Promise.all(
      rows.map(async (r) => ({
        renderId: r.id,
        productName: r.productName,
        width: r.width,
        height: r.height,
        savedAt: r.savedAt?.toISOString() ?? null,
        viewUrl: await ctx.services.spacePhotos.createReadUrl(
          r.storageKey ?? '',
          VIEW_URL_TTL_SECONDS,
        ),
      })),
    );
  }),

  /** Subida de una imagen de inspiración (mismo flujo de 3 pasos que las fotos del Finder). */
  createImageUpload: designerProcedure
    .input(createBoardImageUploadInputSchema)
    .mutation(async ({ ctx, input }): Promise<PhotoUploadIntent> => {
      const designerId = ctx.designer.id;
      const board = await ownBoard(ctx, designerId, input.boardId);
      await enforceRateLimits(ctx, [[BOARD_RATE_LIMITS.imageUploadPerUser, designerId]]);
      const imageId = crypto.randomUUID();
      const storageKey = `${designerId}/board-${imageId}.${EXTENSION_OF[input.contentType]}`;
      await ctx.services.db.insert(boardImages).values({
        id: imageId,
        designerId,
        boardId: board.id,
        storageKey,
        contentType: input.contentType,
        originalName: input.originalName ?? null,
      });
      const upload = await ctx.services.spacePhotos.createUploadUrl(storageKey, input.contentType);
      return {
        projectId: board.id,
        photoId: imageId,
        upload: { ...upload, expiresAt: upload.expiresAt.toISOString() },
        maxBytes: SPACE_PHOTO_MAX_BYTES,
      };
    }),

  confirmImageUpload: designerProcedure
    .input(boardImageIdInputSchema)
    .mutation(async ({ ctx, input }) => {
      const [image] = await ctx.services.db
        .select()
        .from(boardImages)
        .where(and(eq(boardImages.id, input.imageId), eq(boardImages.designerId, ctx.designer.id)));
      if (!image) throw notFound(BOARD_ERRORS.IMAGE_NOT_FOUND);
      if (image.status === 'ready') return { image: await imageOut(ctx, image) };
      if (image.status === 'rejected') {
        throw new TRPCError({ code: 'BAD_REQUEST', message: BOARD_ERRORS.UNSUPPORTED_TYPE });
      }
      const storage = ctx.services.spacePhotos;
      const bytes = await storage.read(image.storageKey);
      if (!bytes || bytes.length === 0) {
        throw new TRPCError({ code: 'PRECONDITION_FAILED', message: BOARD_ERRORS.UPLOAD_MISSING });
      }
      const type = sniffImageType(bytes);
      let normalized: Awaited<ReturnType<typeof normalizeBoardImage>> | null = null;
      let problem: string | null =
        bytes.length > SPACE_PHOTO_MAX_BYTES
          ? BOARD_ERRORS.TOO_LARGE
          : type
            ? null
            : BOARD_ERRORS.UNSUPPORTED_TYPE;
      if (!problem && type) {
        normalized = await normalizeBoardImage(bytes, type).catch(() => null);
        if (!normalized) problem = BOARD_ERRORS.UNSUPPORTED_TYPE;
      }
      if (problem || !type || !normalized) {
        await storage.remove(image.storageKey);
        await ctx.services.db
          .update(boardImages)
          .set({ status: 'rejected' })
          .where(eq(boardImages.id, image.id));
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: problem ?? BOARD_ERRORS.UNSUPPORTED_TYPE,
        });
      }
      await storage.put(image.storageKey, normalized.bytes, type);
      const [ready] = await ctx.services.db
        .update(boardImages)
        .set({
          status: 'ready',
          contentType: type,
          sizeBytes: normalized.bytes.length,
          width: normalized.width,
          height: normalized.height,
          uploadedAt: ctx.services.now(),
        })
        .where(eq(boardImages.id, image.id))
        .returning();
      if (!ready) throw notFound(BOARD_ERRORS.IMAGE_NOT_FOUND);
      return { image: await imageOut(ctx, ready) };
    }),

  addPin: designerProcedure.input(addPinInputSchema).mutation(async ({ ctx, input }) => {
    const designerId = ctx.designer.id;
    await enforceRateLimits(ctx, [[BOARD_RATE_LIMITS.writePerUser, designerId]]);
    let boardId: string;
    let values: {
      type: BoardPinType;
      productId?: string;
      variantId?: string | null;
      renderId?: string;
      imageId?: string;
      imageUrl?: string;
    };
    if (input.type === 'external_image') {
      const [image] = await ctx.services.db
        .select()
        .from(boardImages)
        .where(and(eq(boardImages.id, input.imageId), eq(boardImages.designerId, designerId)));
      if (!image) throw notFound(BOARD_ERRORS.IMAGE_NOT_FOUND);
      if (image.status !== 'ready') {
        throw new TRPCError({ code: 'PRECONDITION_FAILED', message: BOARD_ERRORS.IMAGE_NOT_READY });
      }
      boardId = image.boardId;
      values = { type: 'external_image', imageId: image.id };
    } else {
      boardId = (await ownBoard(ctx, designerId, input.boardId)).id;
      if (input.type === 'product') {
        // Misma regla que la ficha: solo un diseñador activo ve el catálogo.
        if (!isActiveDesignerStatus(ctx.designer.status)) {
          throw notFound(BOARD_ERRORS.PRODUCT_NOT_AVAILABLE);
        }
        const p = await catalogProductForPin(ctx, input.productId, input.variantId);
        values = { type: 'product', ...p };
      } else {
        const [render] = await ctx.services.db
          .select({ id: schema.finderRenders.id })
          .from(schema.finderRenders)
          .where(
            and(
              eq(schema.finderRenders.id, input.renderId),
              eq(schema.finderRenders.designerId, designerId),
              eq(schema.finderRenders.status, 'succeeded'),
              isNotNull(schema.finderRenders.savedAt),
            ),
          );
        if (!render) throw notFound(BOARD_ERRORS.RENDER_NOT_FOUND);
        values = { type: 'ai_generation', renderId: render.id };
      }
    }
    const sectionId = await sectionOfBoard(ctx, boardId, input.sectionId);
    const [{ n, max } = { n: 0, max: -1 }] = await ctx.services.db
      .select({
        n: sql<number>`count(*)::int`,
        max: sql<number>`coalesce(max(${boardPins.sortOrder}) FILTER (WHERE ${sectionId ? sql`${boardPins.sectionId} = ${sectionId}` : sql`${boardPins.sectionId} IS NULL`}), -1)::int`,
      })
      .from(boardPins)
      .where(eq(boardPins.boardId, boardId));
    if (n >= MAX_PINS_PER_BOARD) {
      throw new TRPCError({ code: 'FORBIDDEN', message: BOARD_ERRORS.LIMIT_REACHED });
    }
    // Idempotente: el mismo producto / render / imagen en el mismo tablero devuelve el pin que ya está.
    const [inserted] = await ctx.services.db
      .insert(boardPins)
      .values({ boardId, sectionId, notes: input.notes || null, sortOrder: max + 1, ...values })
      .onConflictDoNothing()
      .returning({ id: boardPins.id });
    const pinId =
      inserted?.id ??
      (
        await ctx.services.db
          .select({ id: boardPins.id })
          .from(boardPins)
          .where(
            and(
              eq(boardPins.boardId, boardId),
              values.productId
                ? eq(boardPins.productId, values.productId)
                : values.renderId
                  ? eq(boardPins.renderId, values.renderId)
                  : eq(boardPins.imageId, values.imageId ?? ''),
            ),
          )
      )[0]?.id;
    if (!pinId) throw new Error('No se pudo guardar el pin');
    await touch(ctx.services.db, ctx, boardId);
    return { pinId, boardId, created: Boolean(inserted) };
  }),

  updatePin: designerProcedure.input(updatePinInputSchema).mutation(async ({ ctx, input }) => {
    const pin = await ownPin(ctx, ctx.designer.id, input.pinId);
    await ctx.services.db
      .update(boardPins)
      .set({ notes: input.notes || null })
      .where(eq(boardPins.id, pin.id));
    return { id: pin.id, notes: input.notes || null };
  }),

  /** "Mover a sección" (o a otra posición): renumera origen y destino en una transacción. */
  movePin: designerProcedure.input(movePinInputSchema).mutation(async ({ ctx, input }) => {
    const pin = await ownPin(ctx, ctx.designer.id, input.pinId);
    const target = await sectionOfBoard(ctx, pin.boardId, input.sectionId);
    await ctx.services.db.transaction(async (tx) => {
      const ids = (await sectionPinIds(tx, pin.boardId, target)).filter((id) => id !== pin.id);
      const order = movePinOrder([...ids, pin.id], pin.id, input.index ?? ids.length);
      await writeOrder(tx, order, target);
      if (pin.sectionId !== target) {
        await writeOrder(tx, await sectionPinIds(tx, pin.boardId, pin.sectionId), pin.sectionId);
      }
      await touch(tx, ctx, pin.boardId);
    });
    return { id: pin.id, sectionId: target };
  }),

  /**
   * Orden completo de una sección (arrastrar y soltar o botones ↑/↓). Si la lista no coincide
   * con los pines actuales (otra pestaña cambió algo) → CONFLICT ORDER_STALE y la UI recarga.
   */
  reorderPins: designerProcedure.input(reorderPinsInputSchema).mutation(async ({ ctx, input }) => {
    await ownBoard(ctx, ctx.designer.id, input.boardId);
    await ctx.services.db.transaction(async (tx) => {
      const current = new Set(await sectionPinIds(tx, input.boardId, input.sectionId));
      if (current.size !== input.pinIds.length || input.pinIds.some((id) => !current.has(id))) {
        throw new TRPCError({ code: 'CONFLICT', message: BOARD_ERRORS.ORDER_STALE });
      }
      await writeOrder(tx, input.pinIds, input.sectionId);
      await touch(tx, ctx, input.boardId);
    });
    return { ok: true };
  }),

  deletePin: designerProcedure.input(pinIdInputSchema).mutation(async ({ ctx, input }) => {
    const pin = await ownPin(ctx, ctx.designer.id, input.pinId);
    const removeKey = await ctx.services.db.transaction(async (tx) => {
      let key: string | null = null;
      await tx.delete(boardPins).where(eq(boardPins.id, pin.id));
      if (pin.imageId) {
        const [img] = await tx
          .delete(boardImages)
          .where(eq(boardImages.id, pin.imageId))
          .returning({ key: boardImages.storageKey });
        key = img?.key ?? null;
      }
      await tx
        .update(boards)
        .set({ coverPinId: null })
        .where(and(eq(boards.id, pin.boardId), eq(boards.coverPinId, pin.id)));
      await writeOrder(tx, await sectionPinIds(tx, pin.boardId, pin.sectionId), pin.sectionId);
      await touch(tx, ctx, pin.boardId);
      return key;
    });
    if (removeKey) await ctx.services.spacePhotos.remove(removeKey).catch(() => undefined);
    return { deleted: true };
  }),

  /**
   * Enlace público (sin login). Solo foto, nombre del producto y "Me gusta": ningún precio,
   * margen, moneda, SKU, fabricante, nota interna ni clave de almacenamiento. El objeto se
   * arma campo por campo y además pasa por `publicBoardSchema` (descarta claves extra).
   */
  publicView: publicProcedure
    .input(publicBoardInputSchema)
    .output(publicBoardSchema)
    .query(async ({ ctx, input }): Promise<PublicBoard> => {
      await enforceRateLimits(ctx, [[BOARD_RATE_LIMITS.publicViewPerIp, ctx.clientIp]]);
      const board = await publicBoardByToken(ctx, input.token);
      const [sections, pins] = await Promise.all([
        loadSections(ctx, board.id),
        loadPins(ctx, board.id),
      ]);
      const visible = pins.filter((p) => p.type !== 'product' || p.productAvailable);
      const mine = new Set<string>();
      if (input.viewerId && visible.length > 0) {
        const rows = await ctx.services.db
          .select({ pinId: boardPinLikes.pinId })
          .from(boardPinLikes)
          .where(
            and(
              inArray(
                boardPinLikes.pinId,
                visible.map((p) => p.id),
              ),
              eq(boardPinLikes.viewerHash, likeHash(ctx, input.viewerId)),
            ),
          );
        for (const r of rows) mine.add(r.pinId);
      }
      return {
        name: board.name,
        description: board.description,
        sections: sections.map((s) => ({ id: s.id, name: s.name })),
        pins: await Promise.all(
          visible.map(async (p) => {
            const image = await pinImage(ctx, p, BOARD_PUBLIC_URL_TTL_SECONDS);
            return {
              id: p.id,
              sectionId: p.sectionId,
              type: p.type,
              title: p.type === 'product' ? p.productName : null,
              imageUrl: image.imageUrl,
              width: image.width,
              height: image.height,
              likes: p.likes,
              likedByMe: mine.has(p.id),
            };
          }),
        ),
      };
    }),

  publicLike: publicProcedure.input(publicLikeInputSchema).mutation(async ({ ctx, input }) => {
    await enforceRateLimits(ctx, [[BOARD_RATE_LIMITS.likePerIp, ctx.clientIp]]);
    const board = await publicBoardByToken(ctx, input.token);
    const [pin] = await ctx.services.db
      .select({ id: boardPins.id })
      .from(boardPins)
      .where(and(eq(boardPins.id, input.pinId), eq(boardPins.boardId, board.id)));
    if (!pin) throw notFound(BOARD_ERRORS.PIN_NOT_FOUND);
    const viewerHash = likeHash(ctx, input.viewerId);
    if (input.liked) {
      await ctx.services.db
        .insert(boardPinLikes)
        .values({ pinId: pin.id, viewerHash })
        .onConflictDoNothing();
    } else {
      await ctx.services.db
        .delete(boardPinLikes)
        .where(and(eq(boardPinLikes.pinId, pin.id), eq(boardPinLikes.viewerHash, viewerHash)));
    }
    const [{ n } = { n: 0 }] = await ctx.services.db
      .select({ n: sql<number>`count(*)::int` })
      .from(boardPinLikes)
      .where(eq(boardPinLikes.pinId, pin.id));
    return { likes: n, liked: input.liked };
  }),
});
