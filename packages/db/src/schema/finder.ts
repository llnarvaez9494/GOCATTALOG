import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  unique,
  uuid,
  vector,
} from 'drizzle-orm/pg-core';

import { createdAt, id, timestamptz } from './_shared';
import { EMBEDDING_DIMENSIONS } from './ai';
import { products, productVariants } from './catalog';
import { officeCategories } from './reference';
import { designers } from './tenancy';

/** Espejo de los tipos de @gocattalog/domain (finder-detection): db no depende de domain. */
type DetectionStatus = 'none' | 'running' | 'succeeded' | 'failed';
type DetectionVocabulary = 'office' | 'generic';
type DetectionErrorCode = 'timeout' | 'unavailable' | 'provider';
export interface StoredDetectedObject {
  id: string;
  label: string;
  category: string | null;
  confidence: number | null;
  box: { x: number; y: number; width: number; height: number };
  source: 'ai' | 'manual';
}

/**
 * Finder del diseñador (Prompt 11): un proyecto y las fotos del espacio de oficina que sube.
 * Globales (el diseñador no pertenece a un tenant). Los archivos viven en el bucket PRIVADO
 * `space-photos`; aquí solo la clave y los metadatos.
 */
export const finderProjects = pgTable(
  'finder_projects',
  {
    id: id(),
    designerId: uuid('designer_id').notNull(),
    name: text('name'),
    status: text('status').notNull().default('draft'),
    createdAt: createdAt(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.designerId],
      foreignColumns: [designers.id],
      name: 'finder_projects_designer_fk',
    }).onDelete('restrict'),
    unique('finder_projects_designer_id_uq').on(t.designerId, t.id),
    index('finder_projects_designer_created_idx').on(t.designerId, t.createdAt),
    check(
      'finder_projects_name_ck',
      sql`${t.name} IS NULL OR char_length(${t.name}) BETWEEN 1 AND 120`,
    ),
    check('finder_projects_status_ck', sql`${t.status} IN ('draft', 'archived')`),
  ],
).enableRLS();

/**
 * Foto del espacio. `pending` = URL firmada entregada, aún sin confirmar; `ready` = bytes
 * verificados (tipo real y ≤ 10 MB); `rejected` = lo subido no era una imagen válida.
 */
export const spacePhotos = pgTable(
  'space_photos',
  {
    id: id(),
    designerId: uuid('designer_id').notNull(),
    projectId: uuid('project_id').notNull(),
    storageKey: text('storage_key').notNull(),
    status: text('status').notNull().default('pending'),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes'),
    width: integer('width'),
    height: integer('height'),
    originalName: text('original_name'),
    createdAt: createdAt(),
    uploadedAt: timestamptz('uploaded_at'),
    /** Detección del mobiliario (Prompt 12): se guarda para no reprocesar al recargar. */
    detectionStatus: text('detection_status').$type<DetectionStatus>().notNull().default('none'),
    detectionVocabulary: text('detection_vocabulary').$type<DetectionVocabulary>(),
    detectionError: text('detection_error').$type<DetectionErrorCode>(),
    detectionProvider: text('detection_provider'),
    /** Puntos (IA + manuales) con caja normalizada 0–1: ver detectedObjectSchema. */
    detections: jsonb('detections').$type<StoredDetectedObject[]>().notNull().default([]),
    detectionStartedAt: timestamptz('detection_started_at'),
    detectionFinishedAt: timestamptz('detection_finished_at'),
  },
  (t) => [
    foreignKey({
      columns: [t.designerId, t.projectId],
      foreignColumns: [finderProjects.designerId, finderProjects.id],
      name: 'space_photos_project_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.designerId],
      foreignColumns: [designers.id],
      name: 'space_photos_designer_fk',
    }).onDelete('restrict'),
    unique('space_photos_storage_key_uq').on(t.storageKey),
    index('space_photos_project_created_idx').on(t.projectId, t.createdAt),
    index('space_photos_designer_created_idx').on(t.designerId, t.createdAt),
    check('space_photos_status_ck', sql`${t.status} IN ('pending', 'ready', 'rejected')`),
    check(
      'space_photos_detection_status_ck',
      sql`${t.detectionStatus} IN ('none', 'running', 'succeeded', 'failed')`,
    ),
    check(
      'space_photos_detection_vocabulary_ck',
      sql`${t.detectionVocabulary} IS NULL OR ${t.detectionVocabulary} IN ('office', 'generic')`,
    ),
    check(
      'space_photos_detection_error_ck',
      sql`${t.detectionError} IS NULL OR ${t.detectionError} IN ('timeout', 'unavailable', 'provider')`,
    ),
    check('space_photos_detections_array_ck', sql`jsonb_typeof(${t.detections}) = 'array'`),
    check(
      'space_photos_content_type_ck',
      sql`${t.contentType} IN ('image/jpeg', 'image/png', 'image/webp')`,
    ),
    check(
      'space_photos_size_ck',
      sql`${t.sizeBytes} IS NULL OR ${t.sizeBytes} BETWEEN 1 AND 10485760`,
    ),
    check(
      'space_photos_ready_ck',
      sql`${t.status} <> 'ready' OR (${t.sizeBytes} IS NOT NULL AND ${t.uploadedAt} IS NOT NULL)`,
    ),
  ],
).enableRLS();

/**
 * Consulta de Finder Match (Prompt 14): embedding del recorte de un objeto detectado. Es
 * TEMPORAL (expires_at): permite re-filtrar sin volver a llamar al modelo y se borra al vencer.
 */
export const finderMatchQueries = pgTable(
  'finder_match_queries',
  {
    id: id(),
    designerId: uuid('designer_id').notNull(),
    photoId: uuid('photo_id').notNull(),
    /** id del objeto dentro de space_photos.detections. */
    objectId: text('object_id').notNull(),
    officeCategory: text('office_category').notNull(),
    label: text('label').notNull(),
    embedding: vector('embedding', { dimensions: EMBEDDING_DIMENSIONS }).notNull(),
    provider: text('provider').notNull(),
    createdAt: createdAt(),
    expiresAt: timestamptz('expires_at').notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.designerId],
      foreignColumns: [designers.id],
      name: 'finder_match_queries_designer_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.photoId],
      foreignColumns: [spacePhotos.id],
      name: 'finder_match_queries_photo_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.officeCategory],
      foreignColumns: [officeCategories.code],
      name: 'finder_match_queries_category_fk',
    }),
    index('finder_match_queries_designer_created_idx').on(t.designerId, t.createdAt),
    index('finder_match_queries_expires_idx').on(t.expiresAt),
    check('finder_match_queries_expiry_ck', sql`${t.expiresAt} > ${t.createdAt}`),
  ],
).enableRLS();

/**
 * Sesión de reemplazo (Prompt 16): un objeto de la foto + el producto del catálogo que lo
 * reemplaza (y su variante, si se eligió). Cuenta las regeneraciones: el plan Free tiene un
 * máximo por sesión. Volver a pedir el mismo reemplazo reutiliza la sesión (no la reinicia).
 */
export const finderReplaceSessions = pgTable(
  'finder_replace_sessions',
  {
    id: id(),
    designerId: uuid('designer_id').notNull(),
    photoId: uuid('photo_id').notNull(),
    /** id del objeto dentro de space_photos.detections (con su caja al momento de pedirlo). */
    objectId: text('object_id').notNull(),
    objectLabel: text('object_label').notNull(),
    officeCategory: text('office_category').notNull(),
    box: jsonb('box').$type<{ x: number; y: number; width: number; height: number }>().notNull(),
    productId: uuid('product_id').notNull(),
    variantId: uuid('variant_id'),
    regenerationsUsed: smallint('regenerations_used').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.designerId],
      foreignColumns: [designers.id],
      name: 'finder_replace_sessions_designer_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.photoId],
      foreignColumns: [spacePhotos.id],
      name: 'finder_replace_sessions_photo_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.productId],
      foreignColumns: [products.id],
      name: 'finder_replace_sessions_product_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.variantId],
      foreignColumns: [productVariants.id],
      name: 'finder_replace_sessions_variant_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.officeCategory],
      foreignColumns: [officeCategories.code],
      name: 'finder_replace_sessions_category_fk',
    }),
    unique('finder_replace_sessions_target_uq')
      .on(t.designerId, t.photoId, t.objectId, t.productId, t.variantId)
      .nullsNotDistinct(),
    index('finder_replace_sessions_photo_idx').on(t.photoId),
    check('finder_replace_sessions_regenerations_ck', sql`${t.regenerationsUsed} >= 0`),
  ],
).enableRLS();

/**
 * Cada imagen generada de una sesión (attempt 0 = reemplazo inicial, 1… = regeneraciones).
 * `storage_key` apunta al bucket privado de fotos del diseñador; `saved_at` la pasa al histórico
 * del proyecto ("Guardar en el proyecto").
 */
export const finderRenders = pgTable(
  'finder_renders',
  {
    id: id(),
    sessionId: uuid('session_id').notNull(),
    designerId: uuid('designer_id').notNull(),
    attempt: smallint('attempt').notNull(),
    status: text('status').$type<'running' | 'succeeded' | 'failed'>().notNull(),
    /** 'replace' = reemplazo / regeneración; 'chat' = edición del Chat IA (Prompt 18). */
    kind: text('kind').$type<'replace' | 'chat'>().notNull().default('replace'),
    /**
     * Dónde quedó el objeto en ESTA imagen (normalizado 0–1) tras mover / cambiar de tamaño
     * por chat. NULL = la caja de la sesión.
     */
    box: jsonb('box').$type<{ x: number; y: number; width: number; height: number }>(),
    storageKey: text('storage_key'),
    width: integer('width'),
    height: integer('height'),
    provider: text('provider'),
    costUsd: numeric('cost_usd', { precision: 10, scale: 4 }).notNull().default('0'),
    error: text('error'),
    createdAt: createdAt(),
    finishedAt: timestamptz('finished_at'),
    savedAt: timestamptz('saved_at'),
  },
  (t) => [
    foreignKey({
      columns: [t.sessionId],
      foreignColumns: [finderReplaceSessions.id],
      name: 'finder_renders_session_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.designerId],
      foreignColumns: [designers.id],
      name: 'finder_renders_designer_fk',
    }).onDelete('cascade'),
    unique('finder_renders_session_attempt_uq').on(t.sessionId, t.attempt),
    unique('finder_renders_storage_key_uq').on(t.storageKey),
    index('finder_renders_designer_saved_idx').on(t.designerId, t.savedAt),
    check('finder_renders_status_ck', sql`${t.status} IN ('running', 'succeeded', 'failed')`),
    check(
      'finder_renders_succeeded_ck',
      sql`${t.status} <> 'succeeded' OR ${t.storageKey} IS NOT NULL`,
    ),
    check('finder_renders_saved_ck', sql`${t.savedAt} IS NULL OR ${t.status} = 'succeeded'`),
    check('finder_renders_attempt_ck', sql`${t.attempt} >= 0`),
    check('finder_renders_kind_ck', sql`${t.kind} IN ('replace', 'chat')`),
  ],
).enableRLS();

/**
 * Chat IA del reemplazo (Prompt 18): cada instrucción del diseñador con lo que el servidor
 * entendió (intención + parámetros) y el resultado. Una instrucción rechazada (fuera del set)
 * NO llama a la IA ni consume regeneraciones; una aplicada apunta al render que generó.
 */
export const finderChatMessages = pgTable(
  'finder_chat_messages',
  {
    id: id(),
    sessionId: uuid('session_id').notNull(),
    designerId: uuid('designer_id').notNull(),
    message: text('message').notNull(),
    intent: text('intent'),
    params: jsonb('params'),
    outcome: text('outcome')
      .$type<'applied' | 'failed' | 'rejected' | 'navigate' | 'not_found'>()
      .notNull(),
    /** Motivo del rechazo / falla (códigos estables que la UI traduce). */
    reason: text('reason'),
    renderId: uuid('render_id'),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.sessionId],
      foreignColumns: [finderReplaceSessions.id],
      name: 'finder_chat_messages_session_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.designerId],
      foreignColumns: [designers.id],
      name: 'finder_chat_messages_designer_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.renderId],
      foreignColumns: [finderRenders.id],
      name: 'finder_chat_messages_render_fk',
    }).onDelete('cascade'),
    index('finder_chat_messages_session_idx').on(t.sessionId, t.createdAt),
    check(
      'finder_chat_messages_outcome_ck',
      sql`${t.outcome} IN ('applied', 'failed', 'rejected', 'navigate', 'not_found')`,
    ),
    check('finder_chat_messages_length_ck', sql`char_length(${t.message}) <= 280`),
    check(
      'finder_chat_messages_intent_ck',
      sql`${t.intent} IS NULL OR ${t.intent} IN ('change_color', 'resize', 'remove_object', 'other_option', 'move')`,
    ),
    check(
      'finder_chat_messages_applied_ck',
      sql`${t.outcome} <> 'applied' OR ${t.renderId} IS NOT NULL`,
    ),
  ],
).enableRLS();
