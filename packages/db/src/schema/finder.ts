import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { createdAt, id, timestamptz } from './_shared';
import { designers } from './tenancy';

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
