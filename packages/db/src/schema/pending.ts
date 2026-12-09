import { sql, type SQL } from 'drizzle-orm';

/**
 * Campos que pueden quedar "pendiente / solicitar al fabricante". El estado es EXPLÍCITO en la
 * base: cada tabla tiene una columna generada `pending_fields text[]` con los nombres de las
 * columnas vacías, calculada por Postgres a partir de la propia fila (nunca se desincroniza).
 * "No aplica" es un valor, no un pendiente (p. ej. accepts=false, cable_management=false,
 * adjustable_height_range = {"adjustable": false}, swatches_json = []).
 */
export const PENDABLE_PRODUCT_FIELDS = [
  'type',
  'style',
  'collection_code',
  'lead_time_weeks',
  'main_image_url',
] as const;

export const PENDABLE_SPEC_FIELDS = [
  'dimensions_json',
  'materials_json',
  'warranty_years',
  'country_of_origin',
  'moq',
  'packaging_json',
  'installation_required',
  'care_notes',
  'weight_capacity_lbs',
  'adjustable_height_range',
  'cable_management',
  'cable_management_type',
  'quickship',
  'baa_taa_compliant',
  'terms',
] as const;

export const PENDABLE_COM_FIELDS = ['swatches_json', 'min_yards', 'extra_lead_time_days'] as const;

/** Condición de "pendiente" por columna (por defecto: IS NULL). Nombres SIN calificar. */
const CONDITIONS: Record<string, string> = {
  cable_management_type: `"cable_management" IS TRUE AND "cable_management_type" IS NULL`,
  min_yards: `"accepts" AND "min_yards" IS NULL`,
  extra_lead_time_days: `"accepts" AND "extra_lead_time_days" IS NULL`,
};

/** Expresión de la columna generada (array_remove de los NULL del CASE). */
export function pendingFieldsSql(fields: readonly string[]): SQL {
  const cases = fields
    .map((f) => `CASE WHEN ${CONDITIONS[f] ?? `"${f}" IS NULL`} THEN '${f}' END`)
    .join(', ');
  return sql.raw(`array_remove(ARRAY[${cases}]::text[], NULL)`);
}
