import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { createdAt, currency, id, isCurrency, tenantId, timestamptz } from './_shared';
import { addonStatus, addonType } from './enums';
import { designers, tenants, users } from './tenancy';

/** Servicios adicionales que compra un tenant (pago con Stripe en el Prompt 25.5). */
export const addonRequests = pgTable(
  'addon_requests',
  {
    id: id(),
    tenantId: tenantId(),
    addonType: addonType('addon_type').notNull(),
    status: addonStatus('status').notNull().default('requested'),
    stripePaymentId: text('stripe_payment_id').unique('addon_requests_stripe_payment_id_uq'),
    stripePriceId: text('stripe_price_id'),
    amountCents: integer('amount_cents').notNull(),
    currency: currency(),
    requestedAt: timestamptz('requested_at').notNull().defaultNow(),
    paidAt: timestamptz('paid_at'),
    completedAt: timestamptz('completed_at'),
    assignedTo: uuid('assigned_to'),
    notes: text('notes'),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
      name: 'addon_requests_tenant_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.assignedTo],
      foreignColumns: [users.id],
      name: 'addon_requests_assigned_to_fk',
    }).onDelete('set null'),
    index('addon_requests_tenant_status_idx').on(t.tenantId, t.status),
    check('addon_requests_amount_ck', sql`${t.amountCents} >= 0`),
    check('addon_requests_currency_ck', isCurrency(t.currency)),
  ],
).enableRLS();

/**
 * Bandeja de webhooks de Stripe. UNIQUE(stripe_event_id) = idempotencia: un evento
 * reenviado por Stripe choca con el constraint y no se procesa dos veces.
 */
export const stripeEvents = pgTable(
  'stripe_events',
  {
    id: id(),
    stripeEventId: text('stripe_event_id').notNull(),
    eventType: text('event_type').notNull(),
    payloadJson: jsonb('payload_json').notNull(),
    receivedAt: timestamptz('received_at').notNull().defaultNow(),
    processedAt: timestamptz('processed_at'),
  },
  (t) => [
    unique('stripe_events_stripe_event_id_uq').on(t.stripeEventId),
    index('stripe_events_type_received_idx').on(t.eventType, t.receivedAt),
  ],
).enableRLS();

/** Compras de sesiones extra de un diseñador (global, igual que designers). */
export const sessionPurchases = pgTable(
  'session_purchases',
  {
    id: id(),
    designerId: uuid('designer_id').notNull(),
    stripePaymentId: text('stripe_payment_id').notNull(),
    sessionsAdded: integer('sessions_added').notNull(),
    amountCents: integer('amount_cents').notNull(),
    currency: currency(),
    purchasedAt: timestamptz('purchased_at').notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.designerId],
      foreignColumns: [designers.id],
      name: 'session_purchases_designer_fk',
    }).onDelete('restrict'),
    unique('session_purchases_stripe_payment_id_uq').on(t.stripePaymentId),
    index('session_purchases_designer_idx').on(t.designerId, t.purchasedAt),
    check('session_purchases_sessions_ck', sql`${t.sessionsAdded} > 0`),
    check('session_purchases_amount_ck', sql`${t.amountCents} >= 0`),
    check('session_purchases_currency_ck', isCurrency(t.currency)),
  ],
).enableRLS();
