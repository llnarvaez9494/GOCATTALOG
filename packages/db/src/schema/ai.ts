import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  numeric,
  pgTable,
  text,
  unique,
  uuid,
  vector,
} from 'drizzle-orm/pg-core';

import { createdAt, id, tenantId } from './_shared';
import { products, productVariants } from './catalog';
import { designers } from './tenancy';

/** Dimensiones del embedding de imagen (Finder, Prompt 14). */
export const EMBEDDING_DIMENSIONS = 1024;

/** Operaciones de IA (packages/ai-provider). Todas registran costo aquí. */
export const AI_OPERATIONS = [
  'detect_objects',
  'segment_object',
  'replace_object',
  'chat_edit',
  /** Finder Match (Prompt 14): embedding del recorte de un objeto o de una imagen del catálogo. */
  'embed_image',
] as const;
export type AiOperation = (typeof AI_OPERATIONS)[number];

/** Resultado de la llamada: `failed` = intento que no produjo imagen (costo conocido o 0). */
export const AI_GENERATION_STATUSES = ['succeeded', 'failed'] as const;
export type AiGenerationStatus = (typeof AI_GENERATION_STATUSES)[number];

/**
 * Registro de costo de CADA llamada a la IA (stub o real), cacheada o no. Tenant = dueño del
 * catálogo en el que trabaja el diseñador. product_id / variant_hash son obligatorios solo en
 * `replace_object` (el render de una variante); detectar o segmentar una foto no es de un producto.
 */
export const imageGenerations = pgTable(
  'image_generations',
  {
    id: id(),
    /** NULL = trabajo del diseñador fuera de un catálogo (Finder: detección sobre su foto). */
    tenantId: uuid('tenant_id'),
    designerId: uuid('designer_id').notNull(),
    productId: uuid('product_id'),
    variantHash: text('variant_hash'),
    operation: text('operation').$type<AiOperation>().notNull().default('replace_object'),
    status: text('status').$type<AiGenerationStatus>().notNull().default('succeeded'),
    provider: text('provider').notNull(),
    costUsd: numeric('cost_usd', { precision: 10, scale: 4, mode: 'string' })
      .notNull()
      .default('0'),
    cached: boolean('cached').notNull().default(false),
    /** Id del job de la cola (trazabilidad con el log y la dead-letter queue). */
    jobId: text('job_id'),
    error: text('error'),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.designerId],
      foreignColumns: [designers.id],
      name: 'image_generations_designer_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.tenantId, t.productId],
      foreignColumns: [products.tenantId, products.id],
      name: 'image_generations_product_fk',
    }).onDelete('restrict'),
    index('image_generations_tenant_product_idx').on(t.tenantId, t.productId),
    check(
      'image_generations_tenant_product_ck',
      sql`${t.tenantId} IS NOT NULL OR ${t.productId} IS NULL`,
    ),
    index('image_generations_designer_created_idx').on(t.designerId, t.createdAt),
    check('image_generations_cost_ck', sql`${t.costUsd} >= 0`),
    check(
      'image_generations_operation_ck',
      sql`${t.operation} IN ('detect_objects', 'segment_object', 'replace_object', 'chat_edit', 'embed_image')`,
    ),
    check('image_generations_status_ck', sql`${t.status} IN ('succeeded', 'failed')`),
    check(
      'image_generations_variant_ck',
      sql`${t.operation} <> 'replace_object' OR (${t.productId} IS NOT NULL AND ${t.variantHash} IS NOT NULL)`,
    ),
    check('image_generations_cached_cost_ck', sql`NOT ${t.cached} OR ${t.costUsd} = 0`),
  ],
).enableRLS();

/** Cupo mensual del diseñador (global: es de la plataforma, no de un tenant). */
export const sessionsUsage = pgTable(
  'sessions_usage',
  {
    id: id(),
    designerId: uuid('designer_id').notNull(),
    month: date('month', { mode: 'string' }).notNull(),
    sessionsUsed: integer('sessions_used').notNull().default(0),
    regenerationsUsed: integer('regenerations_used').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.designerId],
      foreignColumns: [designers.id],
      name: 'sessions_usage_designer_fk',
    }).onDelete('restrict'),
    unique('sessions_usage_designer_month_uq').on(t.designerId, t.month),
    check('sessions_usage_month_ck', sql`${t.month} = date_trunc('month', ${t.month})::date`),
    check('sessions_usage_counts_ck', sql`${t.sessionsUsed} >= 0 and ${t.regenerationsUsed} >= 0`),
  ],
).enableRLS();

/**
 * Embeddings de imagen para búsqueda vectorial (pgvector). Índice HNSW con distancia
 * coseno (operador <=>). Se llenan en el Prompt 14; aquí solo se prepara la estructura.
 */
export const productEmbeddings = pgTable(
  'product_embeddings',
  {
    id: id(),
    tenantId: tenantId(),
    productId: uuid('product_id').notNull(),
    variantId: uuid('variant_id'),
    imageUrl: text('image_url').notNull(),
    embedding: vector('embedding', { dimensions: EMBEDDING_DIMENSIONS }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.productId],
      foreignColumns: [products.tenantId, products.id],
      name: 'product_embeddings_product_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.tenantId, t.productId, t.variantId],
      foreignColumns: [productVariants.tenantId, productVariants.productId, productVariants.id],
      name: 'product_embeddings_variant_fk',
    }).onDelete('cascade'),
    index('product_embeddings_tenant_product_idx').on(t.tenantId, t.productId),
    index('product_embeddings_embedding_hnsw_idx').using(
      'hnsw',
      t.embedding.op('vector_cosine_ops'),
    ),
  ],
).enableRLS();
