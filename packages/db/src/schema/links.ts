import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { createdAt, id, tenantId, timestamptz } from './_shared';
import { designerLinks, designers, tenants, users } from './tenancy';

/**
 * Vínculo diseñador ↔ tenant (Prompt 09.5): cada intento, cada transición, las invitaciones
 * y los documentos de evidencia. designer_links guarda solo el estado actual.
 */

/** Un intento de solicitud (o la aceptación de una invitación) con lo que se envió. */
export const designerLinkRequests = pgTable(
  'designer_link_requests',
  {
    id: id(),
    tenantId: tenantId(),
    linkId: uuid('link_id').notNull(),
    /** 1..2 = solicitudes del diseñador; 0 = aceptó una invitación (no cuenta). */
    attemptNo: smallint('attempt_no').notNull(),
    source: text('source').notNull(),
    /** Snapshot del perfil: nombre, empresa, sitio web, tipo de práctica, correo y dominio. */
    profileJson: jsonb('profile_json').notNull(),
    evidenceJson: jsonb('evidence_json').notNull().default([]),
    /** Resultado de evaluateLinkRequest (decisión automática o motivos de revisión manual). */
    evaluationJson: jsonb('evaluation_json').notNull().default({}),
    submittedAt: timestamptz('submitted_at').notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.linkId],
      foreignColumns: [designerLinks.tenantId, designerLinks.id],
      name: 'designer_link_requests_link_fk',
    }).onDelete('restrict'),
    index('designer_link_requests_tenant_link_idx').on(t.tenantId, t.linkId, t.submittedAt),
    check('designer_link_requests_attempt_ck', sql`${t.attemptNo} BETWEEN 0 AND 2`),
    check('designer_link_requests_source_ck', sql`${t.source} in ('request', 'invitation')`),
    check(
      'designer_link_requests_source_attempt_ck',
      sql`(${t.source} = 'invitation') = (${t.attemptNo} = 0)`,
    ),
  ],
).enableRLS();

/**
 * Cada transición de estado con su timestamp y actor (NULL = el sistema). Historial
 * inmutable: la migración 0009 bloquea UPDATE/DELETE/TRUNCATE.
 */
export const designerLinkEvents = pgTable(
  'designer_link_events',
  {
    id: id(),
    tenantId: tenantId(),
    linkId: uuid('link_id').notNull(),
    /** 'none' cuando el vínculo nace con esta transición. */
    fromStatus: text('from_status').notNull(),
    toStatus: text('to_status').notNull(),
    action: text('action').notNull(),
    actorId: uuid('actor_id'),
    actorKind: text('actor_kind').notNull(),
    reasonCodes: text('reason_codes')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    note: text('note'),
    requestId: uuid('request_id'),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.linkId],
      foreignColumns: [designerLinks.tenantId, designerLinks.id],
      name: 'designer_link_events_link_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.actorId],
      foreignColumns: [users.id],
      name: 'designer_link_events_actor_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.requestId],
      foreignColumns: [designerLinkRequests.id],
      name: 'designer_link_events_request_fk',
    }).onDelete('restrict'),
    index('designer_link_events_tenant_link_idx').on(t.tenantId, t.linkId, t.createdAt),
    check(
      'designer_link_events_action_ck',
      sql`${t.action} in ('request', 'accept_invitation', 'auto_approve', 'approve', 'reject', 'reject_definitively', 're_request')`,
    ),
    check(
      'designer_link_events_actor_kind_ck',
      sql`${t.actorKind} in ('designer', 'tenant', 'admin', 'system')`,
    ),
    check(
      'designer_link_events_system_actor_ck',
      sql`(${t.actorKind} = 'system') = (${t.actorId} is null)`,
    ),
  ],
).enableRLS();

/** Invitación de un tenant: por enlace o por correo. Solo se guarda el hash del token. */
export const designerInvitations = pgTable(
  'designer_invitations',
  {
    id: id(),
    tenantId: tenantId(),
    /** NULL = enlace abierto (cualquier diseñador con el enlace). */
    email: text('email'),
    tokenHash: text('token_hash').notNull().unique('designer_invitations_token_hash_uq'),
    createdBy: uuid('created_by').notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
    /** Un enlace abierto se puede usar varias veces; uno por correo, una sola. */
    multiUse: boolean('multi_use').notNull().default(false),
    uses: integer('uses').notNull().default(0),
    revokedAt: timestamptz('revoked_at'),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
      name: 'designer_invitations_tenant_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.createdBy],
      foreignColumns: [users.id],
      name: 'designer_invitations_created_by_fk',
    }).onDelete('restrict'),
    index('designer_invitations_tenant_created_idx').on(t.tenantId, t.createdAt),
    check('designer_invitations_uses_ck', sql`${t.uses} >= 0`),
    check(
      'designer_invitations_email_lower_ck',
      sql`${t.email} is null or ${t.email} = lower(${t.email})`,
    ),
    check('designer_invitations_multi_use_ck', sql`not ${t.multiUse} or ${t.email} is null`),
  ],
).enableRLS();

/**
 * Documentos de evidencia que sube el diseñador (bucket PRIVADO `designer-evidence`). Solo
 * los ven él y los tenants a los que se los envió en una solicitud.
 */
export const designerEvidenceFiles = pgTable(
  'designer_evidence_files',
  {
    id: id(),
    designerId: uuid('designer_id').notNull(),
    storageUrl: text('storage_url').notNull(),
    fileName: text('file_name'),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.designerId],
      foreignColumns: [designers.id],
      name: 'designer_evidence_files_designer_fk',
    }).onDelete('restrict'),
    unique('designer_evidence_files_designer_id_uq').on(t.designerId, t.id),
    index('designer_evidence_files_designer_idx').on(t.designerId, t.createdAt),
    check('designer_evidence_files_size_ck', sql`${t.sizeBytes} > 0`),
  ],
).enableRLS();

/**
 * Notificaciones en la app, por usuario (global: los diseñadores no tienen tenant).
 * about_tenant_id = de qué tenant trata, si aplica.
 */
export const notifications = pgTable(
  'notifications',
  {
    id: id(),
    userId: uuid('user_id').notNull(),
    aboutTenantId: uuid('about_tenant_id'),
    kind: text('kind').notNull(),
    payloadJson: jsonb('payload_json').notNull().default({}),
    readAt: timestamptz('read_at'),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.userId],
      foreignColumns: [users.id],
      name: 'notifications_user_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.aboutTenantId],
      foreignColumns: [tenants.id],
      name: 'notifications_about_tenant_fk',
    }).onDelete('cascade'),
    index('notifications_user_created_idx').on(t.userId, t.createdAt),
  ],
).enableRLS();

/**
 * Bandeja de salida de correo (patrón outbox): el correo se encola en la MISMA transacción
 * que el cambio de estado y se envía después. Nunca se pierde ni se manda de un cambio que
 * no ocurrió.
 */
export const emailOutbox = pgTable(
  'email_outbox',
  {
    id: id(),
    toEmail: text('to_email').notNull(),
    template: text('template').notNull(),
    payloadJson: jsonb('payload_json').notNull().default({}),
    status: text('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    sentAt: timestamptz('sent_at'),
    createdAt: createdAt(),
  },
  (t) => [
    index('email_outbox_status_created_idx').on(t.status, t.createdAt),
    check('email_outbox_status_ck', sql`${t.status} in ('pending', 'sent', 'failed')`),
    check('email_outbox_attempts_ck', sql`${t.attempts} >= 0`),
  ],
).enableRLS();
