import { sql } from 'drizzle-orm';
import {
  char,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  primaryKey,
  smallint,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { createdAt, id, isCurrency, tenantId, timestamptz } from './_shared';
import {
  approvalPolicy,
  designerLinkStatus,
  designerStatus,
  premiumStatus,
  subscriptionPlan,
  subscriptionStatus,
  userRole,
} from './enums';
import { officeCategories } from './reference';

/**
 * Tenants (fabricantes y dealers). Los datos comerciales y el estado del onboarding del
 * fabricante (Prompt 06) viven aquí; el branding visual en branding_json.
 */
export const tenants = pgTable(
  'tenants',
  {
    id: id(),
    /** Nombre comercial (el que ve el diseñador). */
    name: text('name').notNull(),
    legalName: text('legal_name'),
    brandingJson: jsonb('branding_json').notNull().default({}),
    contactEmail: text('contact_email').notNull(),
    /** Correo al que llegan las solicitudes de cotización. */
    quoteEmail: text('quote_email'),
    phone: text('phone'),
    website: text('website'),
    localeDefault: text('locale_default').notNull().default('en-US'),
    /** Moneda por defecto de los productos nuevos. */
    currency: char('currency', { length: 3 }).notNull().default('USD'),
    /** Umbral enterprise por defecto de los productos nuevos (unidades). */
    enterpriseThreshold: integer('enterprise_threshold').notNull().default(10),
    approvalPolicy: approvalPolicy('approval_policy').notNull().default('manual'),
    stripeCustomerId: text('stripe_customer_id').unique('tenants_stripe_customer_id_uq'),
    subscriptionStatus: subscriptionStatus('subscription_status').notNull().default('none'),
    subscriptionPlan: subscriptionPlan('subscription_plan'),
    /** Paso del wizard en el que se retoma (1..6). Guardado parcial. */
    onboardingStep: smallint('onboarding_step').notNull().default(1),
    /** Null = onboarding sin terminar. */
    onboardingCompletedAt: timestamptz('onboarding_completed_at'),
    createdAt: createdAt(),
  },
  (t) => [
    check('tenants_currency_ck', isCurrency(t.currency)),
    check('tenants_enterprise_threshold_ck', sql`${t.enterpriseThreshold} > 0`),
    check('tenants_onboarding_step_ck', sql`${t.onboardingStep} BETWEEN 1 AND 6`),
  ],
).enableRLS();

/**
 * Categorías de oficina que maneja el fabricante (paso 4 del onboarding). Determinan qué
 * categorías ve el diseñador en los filtros del Finder para este tenant.
 */
export const tenantCategories = pgTable(
  'tenant_categories',
  {
    tenantId: tenantId(),
    categoryCode: text('category_code').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'tenant_categories_pk', columns: [t.tenantId, t.categoryCode] }),
    foreignKey({
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
      name: 'tenant_categories_tenant_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.categoryCode],
      foreignColumns: [officeCategories.code],
      name: 'tenant_categories_category_fk',
    })
      .onDelete('restrict')
      .onUpdate('cascade'),
  ],
).enableRLS();

/**
 * Usuarios. tenant_id es obligatorio para fabricantes y dealers; los diseñadores
 * (multi-tenant vía designer_links) y los admins de plataforma no pertenecen a un tenant.
 */
export const users = pgTable(
  'users',
  {
    id: id(),
    tenantId: uuid('tenant_id'),
    role: userRole('role').notNull(),
    email: text('email').notNull(),
    emailDomain: text('email_domain').notNull(),
    verifiedAt: timestamptz('verified_at'),
    authProviderId: text('auth_provider_id').unique('users_auth_provider_id_uq'),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
      name: 'users_tenant_fk',
    }).onDelete('restrict'),
    uniqueIndex('users_email_lower_uq').on(sql`lower(${t.email})`),
    index('users_tenant_role_idx').on(t.tenantId, t.role),
    check(
      'users_tenant_by_role_ck',
      sql`(${t.role} in ('manufacturer', 'dealer')) = (${t.tenantId} is not null)`,
    ),
    check('users_email_domain_lower_ck', sql`${t.emailDomain} = lower(${t.emailDomain})`),
  ],
).enableRLS();

/** Perfil de diseñador: identidad global que se vincula a varios tenants. */
export const designers = pgTable(
  'designers',
  {
    id: id(),
    userId: uuid('user_id').notNull(),
    company: text('company'),
    website: text('website'),
    credentialsJson: jsonb('credentials_json').notNull().default({}),
    status: designerStatus('status').notNull().default('pending'),
    stripeCustomerId: text('stripe_customer_id').unique('designers_stripe_customer_id_uq'),
    premiumStatus: premiumStatus('premium_status').notNull().default('free'),
    premiumSince: timestamptz('premium_since'),
    extraSessionsBalance: integer('extra_sessions_balance').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.userId],
      foreignColumns: [users.id],
      name: 'designers_user_fk',
    }).onDelete('restrict'),
    unique('designers_user_uq').on(t.userId),
    check('designers_extra_sessions_ck', sql`${t.extraSessionsBalance} >= 0`),
  ],
).enableRLS();

export const designerLinks = pgTable(
  'designer_links',
  {
    id: id(),
    designerId: uuid('designer_id').notNull(),
    tenantId: tenantId(),
    status: designerLinkStatus('status').notNull().default('pending'),
    approvedBy: uuid('approved_by'),
    approvedAt: timestamptz('approved_at'),
    rejectionReason: text('rejection_reason'),
    attempts: integer('attempts').notNull().default(0),
    lastAttemptAt: timestamptz('last_attempt_at'),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.designerId],
      foreignColumns: [designers.id],
      name: 'designer_links_designer_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
      name: 'designer_links_tenant_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.approvedBy],
      foreignColumns: [users.id],
      name: 'designer_links_approved_by_fk',
    }).onDelete('set null'),
    unique('designer_links_designer_tenant_uq').on(t.designerId, t.tenantId),
    index('designer_links_tenant_status_idx').on(t.tenantId, t.status),
    check('designer_links_attempts_ck', sql`${t.attempts} >= 0`),
  ],
).enableRLS();
