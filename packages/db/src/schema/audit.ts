import { foreignKey, index, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';

import { createdAt, id } from './_shared';
import { tenants } from './tenancy';

/**
 * Bitácora de auditoría. tenant_id es NULL solo para acciones de plataforma.
 * actor_id no tiene FK a propósito: el registro sobrevive aunque el usuario desaparezca.
 */
export const auditLog = pgTable(
  'audit_log',
  {
    id: id(),
    tenantId: uuid('tenant_id'),
    actorId: uuid('actor_id'),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id'),
    metadataJson: jsonb('metadata_json').notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
      name: 'audit_log_tenant_fk',
    }).onDelete('restrict'),
    index('audit_log_tenant_created_idx').on(t.tenantId, t.createdAt),
    index('audit_log_target_idx').on(t.targetType, t.targetId),
  ],
).enableRLS();
