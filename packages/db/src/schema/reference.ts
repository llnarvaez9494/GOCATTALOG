import { sql } from 'drizzle-orm';
import { check, integer, pgTable, text } from 'drizzle-orm/pg-core';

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

/**
 * Tipos de asset de producto (estándares de la industria). Antes era el enum asset_type;
 * desde 0006 es una tabla para que agregar un tipo sea un INSERT.
 */
export const assetTypes = pgTable(
  'asset_types',
  {
    code: text('code').primaryKey(),
    groupCode: text('group_code').notNull(),
    label: text('label').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      'asset_types_group_ck',
      sql`${t.groupCode} in ('technical', 'commercial', 'sustainability', 'manuals', 'marketing', 'visual')`,
    ),
  ],
).enableRLS();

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

/** Grupos de assets (deben coincidir con asset_types_group_ck). */
export const ASSET_GROUP_CODES = [
  'technical',
  'commercial',
  'sustainability',
  'manuals',
  'marketing',
  'visual',
] as const;

/** Valores base de asset_types (deben coincidir con la migración 0006), en orden. */
export const ASSET_TYPE_ROWS = [
  { code: 'dwg', group: 'technical', label: 'AutoCAD 2D (DWG)' },
  { code: 'dwg_3d', group: 'technical', label: 'AutoCAD 3D (DWG)' },
  { code: 'revit', group: 'technical', label: 'Revit' },
  { code: 'sketchup', group: 'technical', label: 'SketchUp' },
  { code: 'bim', group: 'technical', label: 'BIM (IFC)' },
  { code: 'cet', group: 'technical', label: 'CET Designer' },
  { code: 'tear_sheet', group: 'commercial', label: 'Tear sheet (sin precio)' },
  { code: 'price_list', group: 'commercial', label: 'Price list' },
  { code: 'com_col_form', group: 'commercial', label: 'COM/COL form' },
  { code: 'freight_program', group: 'commercial', label: 'Freight program' },
  { code: 'warranty', group: 'commercial', label: 'Warranty' },
  { code: 'epd', group: 'sustainability', label: 'EPD' },
  {
    code: 'sustainability_cert',
    group: 'sustainability',
    label: 'Certificaciones (Greenguard, LEVEL)',
  },
  { code: 'recycling_instructions', group: 'sustainability', label: 'Instrucciones de reciclaje' },
  { code: 'manual', group: 'manuals', label: 'User manual' },
  { code: 'disassembly_instructions', group: 'manuals', label: 'Disassembly instructions' },
  { code: 'hi_res_images', group: 'marketing', label: 'Hi-res images' },
  { code: 'presentation', group: 'marketing', label: 'Digital presentation' },
  { code: 'video', group: 'marketing', label: 'Video' },
  { code: 'white_bg_photo', group: 'visual', label: 'Foto fondo blanco' },
  { code: '3d_model', group: 'visual', label: 'Modelo 3D' },
] as const satisfies readonly {
  code: string;
  group: (typeof ASSET_GROUP_CODES)[number];
  label: string;
}[];

export const ASSET_TYPE_CODES = ASSET_TYPE_ROWS.map((r) => r.code);
export type AssetTypeCode = (typeof ASSET_TYPE_ROWS)[number]['code'];
