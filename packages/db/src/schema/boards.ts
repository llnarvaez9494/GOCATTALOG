import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { createdAt, id, timestamptz } from './_shared';
import { products, productVariants } from './catalog';
import { finderRenders } from './finder';
import { designers } from './tenancy';

/** Espejo de BOARD_PIN_TYPES de @gocattalog/domain (db no depende de domain). */
export type StoredBoardPinType = 'external_image' | 'product' | 'ai_generation';

/**
 * Tableros del diseñador (Prompt 19): mood boards tipo Pinterest. Globales (el diseñador no
 * pertenece a un tenant). `share_token` es el enlace de presentación `/board/<token>`: solo
 * responde si `is_public`. Regenerarlo invalida los enlaces anteriores.
 * `cover_pin_id` = portada elegida; NULL (o un pin ya borrado) = el primer pin del tablero.
 */
export const boards = pgTable(
  'boards',
  {
    id: id(),
    designerId: uuid('designer_id').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    isPublic: boolean('is_public').notNull().default(false),
    shareToken: text('share_token').notNull(),
    coverPinId: uuid('cover_pin_id'),
    createdAt: createdAt(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.designerId],
      foreignColumns: [designers.id],
      name: 'boards_designer_fk',
    }).onDelete('restrict'),
    unique('boards_share_token_uq').on(t.shareToken),
    unique('boards_designer_id_uq').on(t.designerId, t.id),
    index('boards_designer_updated_idx').on(t.designerId, t.updatedAt),
    check('boards_name_ck', sql`char_length(${t.name}) BETWEEN 1 AND 120`),
    check(
      'boards_description_ck',
      sql`${t.description} IS NULL OR char_length(${t.description}) <= 1000`,
    ),
    check('boards_share_token_ck', sql`${t.shareToken} ~ '^[A-Za-z0-9_-]{32}$'`),
  ],
).enableRLS();

/** Secciones del tablero ("Sillas", "Telas"…), en el orden que elige el diseñador. */
export const boardSections = pgTable(
  'board_sections',
  {
    id: id(),
    boardId: uuid('board_id').notNull(),
    name: text('name').notNull(),
    sortOrder: smallint('sort_order').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.boardId],
      foreignColumns: [boards.id],
      name: 'board_sections_board_fk',
    }).onDelete('cascade'),
    unique('board_sections_board_id_uq').on(t.boardId, t.id),
    index('board_sections_board_order_idx').on(t.boardId, t.sortOrder),
    check('board_sections_name_ck', sql`char_length(${t.name}) BETWEEN 1 AND 60`),
    check('board_sections_sort_ck', sql`${t.sortOrder} >= 0`),
  ],
).enableRLS();

/**
 * Imagen de inspiración subida por el diseñador a un tablero. Vive en el bucket PRIVADO de
 * fotos (clave `<designer>/board-<id>.<ext>`); la vista pública firma URLs por petición.
 */
export const boardImages = pgTable(
  'board_images',
  {
    id: id(),
    designerId: uuid('designer_id').notNull(),
    boardId: uuid('board_id').notNull(),
    storageKey: text('storage_key').notNull(),
    status: text('status').$type<'pending' | 'ready' | 'rejected'>().notNull().default('pending'),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes'),
    width: integer('width'),
    height: integer('height'),
    originalName: text('original_name'),
    createdAt: createdAt(),
    uploadedAt: timestamptz('uploaded_at'),
  },
  (t) => [
    foreignKey({
      columns: [t.designerId, t.boardId],
      foreignColumns: [boards.designerId, boards.id],
      name: 'board_images_board_fk',
    }).onDelete('cascade'),
    unique('board_images_storage_key_uq').on(t.storageKey),
    index('board_images_board_idx').on(t.boardId),
    check('board_images_status_ck', sql`${t.status} IN ('pending', 'ready', 'rejected')`),
    check(
      'board_images_content_type_ck',
      sql`${t.contentType} IN ('image/jpeg', 'image/png', 'image/webp')`,
    ),
    check(
      'board_images_size_ck',
      sql`${t.sizeBytes} IS NULL OR ${t.sizeBytes} BETWEEN 1 AND 10485760`,
    ),
    check(
      'board_images_ready_ck',
      sql`${t.status} <> 'ready' OR (${t.sizeBytes} IS NOT NULL AND ${t.uploadedAt} IS NOT NULL)`,
    ),
  ],
).enableRLS();

/**
 * Pin del tablero. La referencia es tipada (en vez de un `reference_id` genérico) para que la
 * base garantice integridad y borrado en cascada:
 * - product → product_id (+ variant_id) e image_url = foto PÚBLICA del catálogo (instantánea);
 * - ai_generation → render_id (imagen del histórico del Finder, privada: se firma al leer);
 * - external_image → image_id (board_images, privada: se firma al leer).
 * `sort_order` es denso (0..n-1) dentro de cada sección (NULL = "sin sección").
 */
export const boardPins = pgTable(
  'board_pins',
  {
    id: id(),
    boardId: uuid('board_id').notNull(),
    sectionId: uuid('section_id'),
    type: text('type').$type<StoredBoardPinType>().notNull(),
    productId: uuid('product_id'),
    variantId: uuid('variant_id'),
    renderId: uuid('render_id'),
    imageId: uuid('image_id'),
    imageUrl: text('image_url'),
    notes: text('notes'),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.boardId],
      foreignColumns: [boards.id],
      name: 'board_pins_board_fk',
    }).onDelete('cascade'),
    // Compuesta: la sección tiene que ser del MISMO tablero. Sin acción al borrar (SET NULL
    // anularía también board_id): deleteSection mueve antes los pines a "sin sección".
    foreignKey({
      columns: [t.boardId, t.sectionId],
      foreignColumns: [boardSections.boardId, boardSections.id],
      name: 'board_pins_section_fk',
    }),
    foreignKey({
      columns: [t.productId],
      foreignColumns: [products.id],
      name: 'board_pins_product_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.variantId],
      foreignColumns: [productVariants.id],
      name: 'board_pins_variant_fk',
    }).onDelete('set null'),
    foreignKey({
      columns: [t.renderId],
      foreignColumns: [finderRenders.id],
      name: 'board_pins_render_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.imageId],
      foreignColumns: [boardImages.id],
      name: 'board_pins_image_fk',
    }).onDelete('cascade'),
    uniqueIndex('board_pins_product_uq')
      .on(t.boardId, t.productId)
      .where(sql`${t.productId} IS NOT NULL`),
    uniqueIndex('board_pins_render_uq')
      .on(t.boardId, t.renderId)
      .where(sql`${t.renderId} IS NOT NULL`),
    uniqueIndex('board_pins_image_uq')
      .on(t.imageId)
      .where(sql`${t.imageId} IS NOT NULL`),
    index('board_pins_board_section_order_idx').on(t.boardId, t.sectionId, t.sortOrder),
    check('board_pins_sort_ck', sql`${t.sortOrder} >= 0`),
    check('board_pins_notes_ck', sql`${t.notes} IS NULL OR char_length(${t.notes}) <= 500`),
    check(
      'board_pins_type_ck',
      sql`(${t.type} = 'product' AND ${t.productId} IS NOT NULL AND ${t.imageUrl} IS NOT NULL AND ${t.renderId} IS NULL AND ${t.imageId} IS NULL)
        OR (${t.type} = 'ai_generation' AND ${t.renderId} IS NOT NULL AND ${t.productId} IS NULL AND ${t.variantId} IS NULL AND ${t.imageId} IS NULL AND ${t.imageUrl} IS NULL)
        OR (${t.type} = 'external_image' AND ${t.imageId} IS NOT NULL AND ${t.productId} IS NULL AND ${t.variantId} IS NULL AND ${t.renderId} IS NULL AND ${t.imageUrl} IS NULL)`,
    ),
  ],
).enableRLS();

/**
 * "Me gusta" del cliente en el enlace público (sin login). `viewer_hash` = seudónimo del
 * visitante (id aleatorio que guarda su navegador): un voto por visitante y por pin.
 */
export const boardPinLikes = pgTable(
  'board_pin_likes',
  {
    id: id(),
    pinId: uuid('pin_id').notNull(),
    viewerHash: text('viewer_hash').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.pinId],
      foreignColumns: [boardPins.id],
      name: 'board_pin_likes_pin_fk',
    }).onDelete('cascade'),
    unique('board_pin_likes_viewer_uq').on(t.pinId, t.viewerHash),
  ],
).enableRLS();
