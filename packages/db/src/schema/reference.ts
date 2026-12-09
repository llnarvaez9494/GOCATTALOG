import { integer, pgTable, text } from 'drizzle-orm/pg-core';

import { createdAt } from './_shared';

/**
 * Vocabularios extensibles (globales, sin tenant_id).
 * Agregar una categoría o un estándar nuevo = INSERT de una fila; no requiere migración
 * ni ALTER TYPE. Las filas base viven en la migración 0002 (no en el seed) para que
 * producción las tenga siempre.
 */
export const officeCategories = pgTable('office_categories', {
  code: text('code').primaryKey(),
  label: text('label').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: createdAt(),
}).enableRLS();

export const certificationStandards = pgTable('certification_standards', {
  code: text('code').primaryKey(),
  label: text('label').notNull(),
  createdAt: createdAt(),
}).enableRLS();

/** Valores base de office_category (deben coincidir con la migración 0002). */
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

/** Valores base de certification_standards (deben coincidir con la migración 0002). */
export const CERTIFICATION_STANDARD_CODES = [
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
