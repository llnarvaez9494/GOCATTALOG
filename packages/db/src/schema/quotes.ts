import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { createdAt, currency, id, isCurrency, tenantId, timestamptz } from './_shared';
import { products, productVariants } from './catalog';
import { quoteOrderType, quoteStatus, serviceTier } from './enums';
import { designers, tenants } from './tenancy';

/**
 * Cotizaciones. Historial inmutable: las FKs hacia quotes/quote_items son RESTRICT y la
 * migración 0002 agrega triggers que bloquean DELETE y TRUNCATE en ambas tablas. Desde 0018 un
 * ítem se puede borrar SOLO mientras su cotización es borrador (es el carrito, no historial).
 */
export const quotes = pgTable(
  'quotes',
  {
    id: id(),
    designerId: uuid('designer_id').notNull(),
    tenantId: tenantId(),
    /** Fase 2: dealer (tenant de tipo dealer) que atenderá la cotización. */
    dealerId: uuid('dealer_id'),
    status: quoteStatus('status').notNull().default('draft'),
    /** Total = Σ ítems + instalación. En borrador es el "último conocido"; el checkout lo recalcula. */
    total: numeric('total', { precision: 12, scale: 2, mode: 'string' }).notNull().default('0'),
    /**
     * Servicio logístico (Prompt 22, reemplaza a requires_installation del Prompt 21) y su costo
     * (base + por artículo × unidades, de tenant_service_pricing), incluido en total.
     */
    serviceTier: serviceTier('service_tier').notNull().default('dropoff'),
    installationCostCents: integer('installation_cost_cents').notNull().default(0),
    orderType: quoteOrderType('order_type').notNull().default('quote'),
    currency: currency(),
    payloadJson: jsonb('payload_json').notNull().default({}),
    formatsJson: jsonb('formats_json').notNull().default([]),
    createdAt: createdAt(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.designerId],
      foreignColumns: [designers.id],
      name: 'quotes_designer_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
      name: 'quotes_tenant_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.dealerId],
      foreignColumns: [tenants.id],
      name: 'quotes_dealer_fk',
    }).onDelete('restrict'),
    unique('quotes_tenant_id_uq').on(t.tenantId, t.id),
    index('quotes_tenant_designer_idx').on(t.tenantId, t.designerId),
    index('quotes_tenant_status_idx').on(t.tenantId, t.status),
    check('quotes_total_ck', sql`${t.total} >= 0`),
    check(
      'quotes_installation_cost_ck',
      sql`${t.installationCostCents} >= 0 and (${t.serviceTier} <> 'dropoff' or ${t.installationCostCents} = 0)`,
    ),
    // ::text: 'ordered' es un valor nuevo del enum (no se puede usar tipado en la misma migración).
    check(
      'quotes_ordered_ck',
      sql`(${t.status}::text = 'ordered') = (${t.orderType} = 'direct_purchase')`,
    ),
    // Un solo carrito (borrador) por diseñador y fabricante.
    uniqueIndex('quotes_designer_tenant_draft_uq')
      .on(t.designerId, t.tenantId)
      .where(sql`${t.status} = 'draft'`),
    check('quotes_currency_ck', isCurrency(t.currency)),
  ],
).enableRLS();

export const quoteItems = pgTable(
  'quote_items',
  {
    id: id(),
    tenantId: tenantId(),
    quoteId: uuid('quote_id').notNull(),
    productId: uuid('product_id').notNull(),
    variantId: uuid('variant_id'),
    /** Snapshots (Prompt 21): el ítem se lee igual aunque el producto cambie o se borre. */
    productName: text('product_name').notNull(),
    variantName: text('variant_name'),
    quantity: integer('quantity').notNull(),
    unitPrice: numeric('unit_price', { precision: 12, scale: 2, mode: 'string' }).notNull(),
    /**
     * Configuración exacta elegida en el configurador (Prompt 17): atributos, COM (foto de la
     * tela), desglose del precio y plazo. NULL = ítem sin configurar (anterior al Prompt 17).
     */
    configurationJson: jsonb('configuration_json'),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.quoteId],
      foreignColumns: [quotes.tenantId, quotes.id],
      name: 'quote_items_quote_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.tenantId, t.productId],
      foreignColumns: [products.tenantId, products.id],
      name: 'quote_items_product_fk',
    }).onDelete('restrict'),
    // MATCH SIMPLE: si variant_id es NULL la FK no aplica (ítem sin variante).
    foreignKey({
      columns: [t.tenantId, t.productId, t.variantId],
      foreignColumns: [productVariants.tenantId, productVariants.productId, productVariants.id],
      name: 'quote_items_variant_fk',
    }).onDelete('restrict'),
    index('quote_items_tenant_quote_idx').on(t.tenantId, t.quoteId),
    check('quote_items_quantity_ck', sql`${t.quantity} > 0`),
    check('quote_items_unit_price_ck', sql`${t.unitPrice} >= 0`),
    check(
      'quote_items_configuration_ck',
      sql`${t.configurationJson} is null or jsonb_typeof(${t.configurationJson}) = 'object'`,
    ),
  ],
).enableRLS();
