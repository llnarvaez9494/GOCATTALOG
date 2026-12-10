import { z } from 'zod';

import {
  codeSchema,
  commercialTabSchema,
  complianceTabSchema,
  emptyProductForm,
  identificationTabSchema,
  logisticsTabSchema,
  money,
  productFormSchema,
  skuSchema,
  specificationsTabSchema,
  technicalTabSchema,
  visualTabSchema,
  assetSlotSchema,
  type ProductForm,
} from './catalog';
import { CERTIFICATION_CODES } from './vocabulary';

/**
 * Importación de catálogo con extracción (Prompt 08): el fabricante sube un Excel/CSV/PDF,
 * el sistema propone productos ("bandeja de propuestas") y el fabricante los aprueba.
 */

const MB = 1024 * 1024;

export const IMPORT_FILE_KINDS = ['xlsx', 'csv', 'pdf'] as const;
export type ImportFileKind = (typeof IMPORT_FILE_KINDS)[number];

export const IMPORT_VERSION_STATUSES = ['processing', 'ready', 'failed'] as const;
export type ImportVersionStatus = (typeof IMPORT_VERSION_STATUSES)[number];

export const IMPORT_ITEM_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type ImportItemStatus = (typeof IMPORT_ITEM_STATUSES)[number];

export const IMPORT_STAGES = ['queued', 'reading', 'extracting', 'saving', 'done'] as const;
export type ImportStage = (typeof IMPORT_STAGES)[number];

export const IMPORT_FAILURE_REASONS = [
  'corrupt_file',
  'encrypted_pdf',
  'no_text',
  'unrecognized_columns',
  'no_products',
  'too_many_rows',
  'file_missing',
  'extraction_unavailable',
  'timeout',
  'queue_unavailable',
  'internal_error',
] as const;
export type ImportFailureReason = (typeof IMPORT_FAILURE_REASONS)[number];

/** Fallas que no dependen del archivo: se pueden reintentar. */
export const RETRYABLE_FAILURES = [
  'extraction_unavailable',
  'timeout',
  'queue_unavailable',
  'internal_error',
] as const satisfies readonly ImportFailureReason[];

export const isRetryableFailure = (reason: string | null | undefined) =>
  (RETRYABLE_FAILURES as readonly string[]).includes(reason ?? '');

export const IMPORT_WARNINGS = [
  'category_unmapped',
  'category_inferred',
  'category_not_allowed',
  'price_missing',
  'price_range',
  'currency_mismatch',
  'dimensions_order_assumed',
  'converted_from_cm',
  'certification_ambiguous',
  'certification_unmapped',
  'certification_inherited',
  'image_pending',
  'sku_missing',
  'sku_exists',
  'sku_duplicate_in_file',
  'not_found_in_source',
] as const;
export type ImportWarning = (typeof IMPORT_WARNINGS)[number];

/** Resultado de aprobar un ítem. */
export const IMPORT_OUTCOMES = [
  'created',
  'sku_exists',
  'category_not_allowed',
  'incomplete',
  'invalid',
  'foreign_url',
  'not_pending',
  'updated',
  'discontinued',
  'unchanged',
  /** El producto cambió desde la importación: se recalculó la diferencia, hay que revisarla. */
  'stale',
  /** Tiene cambios críticos y no se confirmaron (acknowledgeCritical). */
  'needs_ack',
] as const;
export type ImportOutcome = (typeof IMPORT_OUTCOMES)[number];

export const IMPORT_LIMITS = {
  maxRows: 5000,
  maxItems: 1000,
  maxPdfPages: 200,
  maxBytes: { pdf: 50 * MB, xlsx: 20 * MB, csv: 10 * MB },
} as const satisfies {
  maxRows: number;
  maxItems: number;
  maxPdfPages: number;
  maxBytes: Record<ImportFileKind, number>;
};

/** De dónde salió cada producto (trazabilidad). */
export const sourceRefSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('pdf'), page: z.number().int().min(1) }),
  z.object({ kind: z.literal('sheet'), sheet: z.string().max(100), row: z.number().int().min(1) }),
  z.object({ kind: z.literal('csv'), row: z.number().int().min(1) }),
  /** Descontinuado: el SKU está en el catálogo pero no en el archivo nuevo. */
  z.object({ kind: z.literal('absent') }),
]);
export type SourceRef = z.infer<typeof sourceRefSchema>;

const rawText = (max: number) => z.string().max(max).nullable();

/**
 * Lo que devuelve un extractor de texto (LLM o heurístico): SOLO textos literales y la página.
 * El mapeo a códigos de la base (categoría, certificaciones, precio, medidas) lo hacen
 * normalizadores deterministas, iguales para Excel, CSV y PDF.
 */
export const rawProductSchema = z.object({
  page: z.number().int().min(1),
  sku: rawText(64),
  name: rawText(200),
  category: rawText(120),
  type: rawText(120),
  collection: rawText(120),
  price: rawText(60),
  currency: rawText(10),
  dimensions: rawText(300),
  materials: rawText(500),
  certifications: z.array(z.string().max(160)).max(20),
  leadTime: rawText(60),
  warranty: rawText(60),
  countryOfOrigin: rawText(60),
  weightCapacity: rawText(60),
  excerpt: rawText(2000),
});
export type RawProduct = z.infer<typeof rawProductSchema>;

export const detectedCertificationSchema = z.object({
  text: z.string().max(160),
  code: z.enum(CERTIFICATION_CODES).nullable(),
  via: z.enum(['explicit', 'inferred_from_category']),
});
export type DetectedCertification = z.infer<typeof detectedCertificationSchema>;

/**
 * Propuesta = formulario de producto con SKU, nombre, categoría y precio opcionales (la
 * extracción puede no encontrarlos). Zod 4 no permite `.extend` sobre esquemas con
 * refinamientos: se copian los `shape`.
 */
export const importProposalSchema = z.object({
  identification: z.object({
    ...identificationTabSchema.shape,
    sku: skuSchema.nullable(),
    name: z.string().trim().min(1).max(160).nullable(),
    officeCategory: codeSchema.nullable(),
  }),
  commercial: z.object({ ...commercialTabSchema.shape, basePrice: money.nullable() }),
  visual: visualTabSchema,
  technical: z.object({ ...technicalTabSchema.shape }),
  compliance: complianceTabSchema,
  logistics: z.object({ ...logisticsTabSchema.shape }),
  specifications: specificationsTabSchema,
  assets: z.array(assetSlotSchema).max(21),
});
export type ImportProposal = z.output<typeof importProposalSchema>;

export function emptyProposal(defaults: Parameters<typeof emptyProductForm>[0]): ImportProposal {
  const form = emptyProductForm(defaults);
  return {
    ...form,
    identification: { ...form.identification, sku: null, name: null, officeCategory: null },
    commercial: { ...form.commercial, basePrice: null },
  };
}

export const REQUIRED_FOR_APPROVAL = ['sku', 'name', 'officeCategory', 'basePrice'] as const;
export type RequiredForApproval = (typeof REQUIRED_FOR_APPROVAL)[number];

/** Propuesta → formulario de producto (borrador). Falla si falta un obligatorio o no valida. */
export function proposalToForm(
  p: ImportProposal,
):
  | { ok: true; form: ProductForm }
  | { ok: false; missing: RequiredForApproval[]; issues: string[] } {
  const missing: RequiredForApproval[] = [];
  if (!p.identification.sku) missing.push('sku');
  if (!p.identification.name) missing.push('name');
  if (!p.identification.officeCategory) missing.push('officeCategory');
  if (p.commercial.basePrice === null) missing.push('basePrice');
  if (missing.length > 0) return { ok: false, missing, issues: [] };
  const parsed = productFormSchema.safeParse({
    ...p,
    identification: { ...p.identification, status: 'draft' },
  });
  if (!parsed.success) {
    return {
      ok: false,
      missing: [],
      issues: parsed.error.issues.map((i) => i.path.map(String).join('.')),
    };
  }
  return { ok: true, form: parsed.data };
}

/* ───────── Entradas del router ───────── */

export const importVersionIdInputSchema = z.object({ versionId: z.uuid() });

export const importItemUpdateInputSchema = z.object({
  versionId: z.uuid(),
  itemId: z.uuid(),
  expectedUpdatedAt: z.iso.datetime({ offset: true }),
  data: importProposalSchema,
});

export const importDecisionInputSchema = z.object({
  versionId: z.uuid(),
  itemIds: z.array(z.uuid()).min(1).max(200),
});
