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
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { createdAt, id, tenantId, timestamptz } from './_shared';
import {
  approvalPolicy,
  designerLinkStatus,
  designerStatus,
  premiumStatus,
  subscriptionPlan,
  subscriptionStatus,
  userRole,
} from './enums';

export const tenants = pgTable('tenants', {
  id: id(),
  name: text('name').notNull(),
  brandingJson: jsonb('branding_json').notNull().default({}),
  contactEmail: text('contact_email').notNull(),
  localeDefault: text('locale_default').notNull().default('en-US'),
  approvalPolicy: approvalPolicy('approval_policy').notNull().default('manual'),
  stripeCustomerId: text('stripe_customer_id').unique('tenants_stripe_customer_id_uq'),
  subscriptionStatus: subscriptionStatus('subscription_status').notNull().default('none'),
  subscriptionPlan: subscriptionPlan('subscription_plan'),
  createdAt: createdAt(),
}).enableRLS();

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
