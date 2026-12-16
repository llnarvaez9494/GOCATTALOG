import { schema, type AppDatabase } from '@gocattalog/db';

/** Acciones sensibles que quedan en audit_log. */
export const AUDIT_ACTIONS = {
  LOGIN: 'auth.login',
  LOGOUT: 'auth.logout',
  DESIGNER_LINK_APPROVE: 'designer_link.approve',
  /** Vínculo diseñador ↔ tenant (Prompt 09.5): cada intento y cada transición. */
  DESIGNER_LINK_REQUESTED: 'designer_link.requested',
  DESIGNER_LINK_RE_REQUESTED: 'designer_link.re_requested',
  DESIGNER_LINK_REQUEST_BLOCKED: 'designer_link.request_blocked',
  DESIGNER_LINK_AUTO_APPROVED: 'designer_link.auto_approved',
  DESIGNER_LINK_REJECTED: 'designer_link.rejected',
  DESIGNER_LINK_DEFINITIVELY_REJECTED: 'designer_link.definitively_rejected',
  DESIGNER_INVITATION_CREATED: 'designer_link.invitation_created',
  DESIGNER_INVITATION_ACCEPTED: 'designer_link.invitation_accepted',
  DESIGNER_LINK_SETTINGS_UPDATED: 'designer_link.settings_updated',
  QUOTE_FORMAL_SUBMITTED: 'quote.formal_submitted',
  /** Carrito (Prompt 21): compra directa con pago (simulado) aprobado, y pago rechazado. */
  QUOTE_DIRECT_PURCHASED: 'quote.direct_purchased',
  QUOTE_PAYMENT_DECLINED: 'quote.payment_declined',
  /** Prompt 22: correo de cotización al diseñador y aviso al destinatario (dealer/fabricante). */
  QUOTE_EMAIL_SENT: 'quote.email_sent',
  QUOTE_NOTIFICATION_SENT: 'quote.notification_sent',
  /** Prompt 22: "Hablar con un especialista" y su bandeja. */
  SPECIALIST_INQUIRY_CREATED: 'specialist.inquiry_created',
  SPECIALIST_INQUIRY_ANSWERED: 'specialist.inquiry_answered',
  /** Prompt 22: tarifas del servicio logístico (panel → Logística). */
  SERVICE_PRICING_UPDATED: 'tenant.service_pricing_updated',
  USER_ROLE_CHANGE: 'user.role_change',
  /** "Necesito ayuda" en el wizard de onboarding: solicitud de asistencia. */
  ONBOARDING_HELP_REQUESTED: 'onboarding.help_requested',
  ONBOARDING_COMPLETED: 'onboarding.completed',
  CATALOG_PRODUCT_CREATED: 'catalog.product_created',
  CATALOG_PRODUCT_UPDATED: 'catalog.product_updated',
  CATALOG_PRODUCT_ARCHIVED: 'catalog.product_archived',
  CATALOG_PRODUCT_RESTORED: 'catalog.product_restored',
  /** Ficha del diseñador (Prompt 13): "solicitar al fabricante" un dato pendiente. */
  CATALOG_FIELD_REQUESTED: 'catalog.field_requested',
  /** Importación de catálogo (Prompt 08). */
  CATALOG_IMPORT_UPLOADED: 'catalog.import_uploaded',
  CATALOG_IMPORT_APPROVED: 'catalog.import_approved',
  CATALOG_IMPORT_REJECTED: 'catalog.import_rejected',
  CATALOG_IMPORT_RETRIED: 'catalog.import_retried',
  CATALOG_IMPORT_ROLLED_BACK: 'catalog.import_rolled_back',
  /** "Entrar como" de un admin de plataforma. El endpoint llega en el Prompt 25. */
  ADMIN_IMPERSONATE_START: 'admin.impersonate_start',
  ADMIN_IMPERSONATE_END: 'admin.impersonate_end',
} as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS];

/** Acepta la base o una transacción (para escribir el audit en la misma transacción). */
export type AuditWriter = Pick<AppDatabase, 'insert'>;

export interface AuditEntry {
  action: AuditAction;
  actorId: string | null;
  tenantId: string | null;
  targetType: string;
  targetId: string | null;
  metadata?: Record<string, unknown>;
}

export async function recordAudit(db: AuditWriter, entry: AuditEntry): Promise<void> {
  await db.insert(schema.auditLog).values({
    action: entry.action,
    actorId: entry.actorId,
    tenantId: entry.tenantId,
    targetType: entry.targetType,
    targetId: entry.targetId,
    metadataJson: entry.metadata ?? {},
  });
}

/**
 * Registro del "entrar como" (impersonación) de un admin de plataforma. Preparado para el
 * Prompt 25: la sesión impersonada deberá llamar a esto ANTES de emitir credenciales.
 */
export function auditImpersonationStart(
  db: AuditWriter,
  input: { adminId: string; targetUserId: string; targetTenantId: string | null; reason: string },
): Promise<void> {
  return recordAudit(db, {
    action: AUDIT_ACTIONS.ADMIN_IMPERSONATE_START,
    actorId: input.adminId,
    tenantId: input.targetTenantId,
    targetType: 'user',
    targetId: input.targetUserId,
    metadata: { reason: input.reason },
  });
}
