/**
 * Vocabulario del catálogo que la interfaz traduce (en, fr, es). Los códigos son los de la
 * base: un test verifica que coinciden con los enums de Drizzle y con las filas de referencia
 * sembradas en la migración 0002. Un código nuevo sin traducción muestra la etiqueta de la base.
 */

/** Enum `product_availability`. */
export const AVAILABILITY_CODES = [
  'in_stock',
  'made_to_order',
  'backorder',
  'discontinued',
] as const;
export type AvailabilityCode = (typeof AVAILABILITY_CODES)[number];

/**
 * Estado que muestra el StatusBadge: la disponibilidad del producto más `quick_ship`
 * (sale de `product_specs.quickship`, no es un valor del enum).
 */
export const STOCK_STATUS_CODES = [...AVAILABILITY_CODES, 'quick_ship'] as const;
export type StockStatusCode = (typeof STOCK_STATUS_CODES)[number];

/** Enum `addon_type`. */
export const ADDON_TYPE_CODES = ['seo', 'marketing', 'google_business', 'other'] as const;
export type AddonTypeCode = (typeof ADDON_TYPE_CODES)[number];

/** Filas sembradas de `office_categories` (extensible por INSERT). */
export const OFFICE_CATEGORY_CODES = [
  'task_seating',
  'executive_seating',
  'guest_seating',
  'workstation',
  'benching',
  'meeting_table',
  'private_office_desk',
  'storage',
  'lounge',
  'acoustic',
  'accessory',
] as const;
export type OfficeCategoryCode = (typeof OFFICE_CATEGORY_CODES)[number];

/** Filas sembradas de `certification_standards` (extensible por INSERT). */
export const CERTIFICATION_CODES = [
  'ANSI_BIFMA_X5_1',
  'ANSI_BIFMA_X5_5',
  'ANSI_BIFMA_X5_9',
  'ANSI_BIFMA_X7_1',
  'LEVEL_1',
  'LEVEL_2',
  'LEVEL_3',
  'GREENGUARD',
  'GREENGUARD_GOLD',
  'CAL_117',
  'TB_117_2013',
  'BAA',
  'TAA',
] as const;
export type CertificationCode = (typeof CERTIFICATION_CODES)[number];

/** Enum `certification_status`. */
export const CERTIFICATION_STATUS_CODES = ['certified', 'pending', 'not_applicable'] as const;
export type CertificationStatusCode = (typeof CERTIFICATION_STATUS_CODES)[number];

/** Idiomas de la interfaz. El primero es el de respaldo. */
export const LOCALES = ['en', 'fr', 'es'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';
export const isLocale = (value: unknown): value is Locale =>
  typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
