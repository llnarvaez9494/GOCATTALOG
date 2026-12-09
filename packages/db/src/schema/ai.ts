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

/** Renders generados por IA para un diseñador (tenant = dueño del producto). */
export const imageGenerations = pgTable(
  'image_generations',
  {
    id: id(),
    tenantId: tenantId(),
    designerId: uuid('designer_id').notNull(),
    productId: uuid('product_id').notNull(),
    variantHash: text('variant_hash').notNull(),
    provider: text('provider').notNull(),
    costUsd: numeric('cost_usd', { precision: 10, scale: 4, mode: 'string' })
      .notNull()
      .default('0'),
    cached: boolean('cached').notNull().default(false),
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
    index('image_generations_designer_created_idx').on(t.designerId, t.createdAt),
    check('image_generations_cost_ck', sql`${t.costUsd} >= 0`),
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
