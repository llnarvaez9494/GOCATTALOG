import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { createdAt, id, tenantId, timestamptz } from './_shared';
import { products } from './catalog';
import { serviceTier, specialistInquiryStatus } from './enums';
import { quotes } from './quotes';
import { designers, tenants, users } from './tenancy';

/**
 * Tarifas del servicio logístico por tenant (Prompt 22). Una fila por tier; sin fila (o
 * inactiva) el tier queda "pendiente del dealer" en el carrito. Costo = base + por artículo ×
 * unidades. drop-off siempre cuesta 0 (su fila solo aporta días extra de plazo).
 */
export const tenantServicePricing = pgTable(
  'tenant_service_pricing',
  {
    id: id(),
    tenantId: tenantId(),
    tier: serviceTier('tier').notNull(),
    baseFeeCents: integer('base_fee_cents').notNull().default(0),
    perItemFeeCents: integer('per_item_fee_cents').notNull().default(0),
    leadTimeExtraDays: integer('lead_time_extra_days').notNull().default(0),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
      name: 'tenant_service_pricing_tenant_fk',
    }).onDelete('cascade'),
    // Upsert por (tenant, tier); también es el índice que empieza por tenant_id.
    uniqueIndex('tenant_service_pricing_tenant_tier_uq').on(t.tenantId, t.tier),
    check(
      'tenant_service_pricing_fees_ck',
      sql`${t.baseFeeCents} between 0 and 10000000 and ${t.perItemFeeCents} between 0 and 1000000`,
    ),
    check('tenant_service_pricing_lead_ck', sql`${t.leadTimeExtraDays} between 0 and 365`),
    check(
      'tenant_service_pricing_dropoff_ck',
      sql`${t.tier} <> 'dropoff' or (${t.baseFeeCents} = 0 and ${t.perItemFeeCents} = 0)`,
    ),
  ],
).enableRLS();

/**
 * "Hablar con un especialista" (Prompt 22): consulta del diseñador sobre un producto (ficha) o
 * una cotización (carrito). tenant_id = fabricante del producto/cotización; dealer_id = dealer
 * vinculado que la atiende (si hay). Ambos la ven en su bandeja.
 */
export const specialistInquiries = pgTable(
  'specialist_inquiries',
  {
    id: id(),
    designerId: uuid('designer_id').notNull(),
    tenantId: tenantId(),
    dealerId: uuid('dealer_id'),
    productId: uuid('product_id'),
    quoteId: uuid('quote_id'),
    message: text('message').notNull(),
    status: specialistInquiryStatus('status').notNull().default('open'),
    createdAt: createdAt(),
    answeredAt: timestamptz('answered_at'),
    answeredBy: uuid('answered_by'),
  },
  (t) => [
    foreignKey({
      columns: [t.designerId],
      foreignColumns: [designers.id],
      name: 'specialist_inquiries_designer_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
      name: 'specialist_inquiries_tenant_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.dealerId],
      foreignColumns: [tenants.id],
      name: 'specialist_inquiries_dealer_fk',
    }).onDelete('set null'),
    // MATCH SIMPLE: producto/cotización opcionales, pero siempre del mismo tenant.
    foreignKey({
      columns: [t.tenantId, t.productId],
      foreignColumns: [products.tenantId, products.id],
      name: 'specialist_inquiries_product_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.tenantId, t.quoteId],
      foreignColumns: [quotes.tenantId, quotes.id],
      name: 'specialist_inquiries_quote_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.answeredBy],
      foreignColumns: [users.id],
      name: 'specialist_inquiries_answered_by_fk',
    }).onDelete('set null'),
    index('specialist_inquiries_tenant_created_idx').on(t.tenantId, t.createdAt),
    index('specialist_inquiries_dealer_created_idx').on(t.dealerId, t.createdAt),
    index('specialist_inquiries_designer_created_idx').on(t.designerId, t.createdAt),
    check('specialist_inquiries_message_ck', sql`char_length(${t.message}) between 10 and 1000`),
    check(
      'specialist_inquiries_context_ck',
      sql`${t.productId} is not null or ${t.quoteId} is not null`,
    ),
    check(
      'specialist_inquiries_answered_ck',
      sql`${t.status} = 'open' or ${t.answeredAt} is not null`,
    ),
  ],
).enableRLS();
