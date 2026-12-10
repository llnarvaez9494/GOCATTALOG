import { z } from 'zod';

import { PRODUCT_STATUS_CODES } from './catalog';
import { CURRENCY_CODES } from './onboarding';
import { CERTIFICATION_STATUS_CODES } from './vocabulary';

/**
 * Actualización de catálogo (Prompt 09): una versión nueva se compara contra el catálogo
 * vigente por SKU. La IA propone, el humano aprueba: nada se aplica sin "Aprobar".
 */

/** full = el archivo es el catálogo completo (detecta descontinuados); partial = solo algunos. */
export const IMPORT_SCOPES = ['full', 'partial'] as const;
export type ImportScope = (typeof IMPORT_SCOPES)[number];

export const CHANGE_KINDS = ['new', 'modified', 'discontinued', 'unchanged'] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

/** Campos que se comparan (códigos snake_case, iguales a catalog_changes.field). */
export const DIFF_FIELDS = [
  'name',
  'office_category',
  'base_price',
  'currency',
  'lead_time_weeks',
  'certifications',
  'status',
] as const;
export type DiffField = (typeof DIFF_FIELDS)[number];

export const ANOMALY_RULES = [
  'price_jump',
  'currency_changed',
  'certification_removed',
  'category_changed',
  'reactivated',
  'discontinue_in_open_quotes',
  'mass_discontinue',
] as const;
export type AnomalyRule = (typeof ANOMALY_RULES)[number];

export const ANOMALY_SEVERITIES = ['warning', 'critical'] as const;
export type AnomalySeverity = (typeof ANOMALY_SEVERITIES)[number];

export const ANOMALY_SEVERITY: Record<AnomalyRule, AnomalySeverity> = {
  price_jump: 'warning',
  currency_changed: 'critical',
  certification_removed: 'critical',
  category_changed: 'warning',
  reactivated: 'warning',
  discontinue_in_open_quotes: 'warning',
  mass_discontinue: 'critical',
};

/**
 * Un precio que se multiplica (o divide) por 2 o más se revisa con cuidado: "baja más del
 * 100%" no existe en sentido literal, así que la regla es simétrica (×2 sube 100%, ÷2 baja 50%).
 */
export const PRICE_JUMP_FACTOR = 2;
/** Descontinuar más de max(3, 50% de los activos) en una carga suele ser un archivo equivocado. */
export const MASS_DISCONTINUE = { minCount: 3, share: 0.5 } as const;

const diffValue = z.union([z.string(), z.number(), z.array(z.string()), z.null()]);
export type DiffValue = z.infer<typeof diffValue>;

export const fieldChangeSchema = z.object({
  field: z.enum(DIFF_FIELDS),
  before: diffValue,
  after: diffValue,
  added: z.array(z.string()).optional(),
  removed: z.array(z.string()).optional(),
});
export type FieldChange = z.infer<typeof fieldChangeSchema>;

export const anomalySchema = z.object({
  rule: z.enum(ANOMALY_RULES),
  severity: z.enum(ANOMALY_SEVERITIES),
  field: z.enum(DIFF_FIELDS).nullable(),
  detail: z.record(z.string(), z.union([z.string(), z.number()])),
});
export type Anomaly = z.infer<typeof anomalySchema>;

export const snapshotCertificationSchema = z.object({
  standard: z.string(),
  status: z.enum(CERTIFICATION_STATUS_CODES),
  documentUrl: z.string().nullable(),
});
export type SnapshotCertification = z.infer<typeof snapshotCertificationSchema>;

/** Foto del producto vigente al momento de comparar (lo que el humano revisa como "antes"). */
export const productSnapshotSchema = z.object({
  id: z.uuid(),
  sku: z.string(),
  name: z.string(),
  officeCategory: z.string(),
  /** "685.00" */
  basePrice: z.string(),
  currency: z.enum(CURRENCY_CODES),
  leadTimeWeeks: z.number().int().nullable(),
  status: z.enum(PRODUCT_STATUS_CODES),
  updatedAt: z.string(),
  certifications: z.array(snapshotCertificationSchema),
});
export type ProductSnapshot = z.infer<typeof productSnapshotSchema>;

export interface DiffSummary {
  new: number;
  modified: number;
  discontinued: number;
  unchanged: number;
  /** Cambios (nuevo + modificado + descontinuado). */
  changes: number;
  critical: number;
  warning: number;
  /** Pendientes que se pueden aprobar (excluye "sin cambios"). */
  pendingActionable: number;
  applied: number;
  reverted: number;
}

export const hasCritical = (anomalies: readonly Anomaly[]) =>
  anomalies.some((a) => a.severity === 'critical');

export const importApproveInputSchema = z.object({
  versionId: z.uuid(),
  itemIds: z.array(z.uuid()).min(1).max(200),
  /** Confirma explícitamente los cambios críticos (certificación que desaparece, etc.). */
  acknowledgeCritical: z.boolean().default(false),
});
