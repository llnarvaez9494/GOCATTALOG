import { z } from 'zod';

import { CURRENCY_CODES, DEFAULT_ENTERPRISE_THRESHOLD, firstProductSchema } from './onboarding';
import {
  AVAILABILITY_CODES,
  CERTIFICATION_CODES,
  CERTIFICATION_STATUS_CODES,
  type CertificationCode,
} from './vocabulary';

/**
 * Catálogo del fabricante (Prompt 07): un esquema Zod por pestaña del formulario y el
 * formulario completo. Los usa el formulario (cliente) y el router `catalogAdmin` (servidor).
 * Un valor `null` = "pendiente / solicitar al fabricante" (la base lo refleja en la columna
 * generada `pending_fields`). "No aplica" es un valor (false, [], {adjustable:false}).
 */

/* ───────────────────────── Vocabulario ───────────────────────── */

/** Enum `product_status`. Archivar = `discontinued` (soft delete). */
export const PRODUCT_STATUS_CODES = ['draft', 'active', 'discontinued'] as const;
export type ProductStatusCode = (typeof PRODUCT_STATUS_CODES)[number];

/** Enum `asset_status`. */
export const ASSET_STATUS_CODES = ['available', 'pending'] as const;
export type AssetStatusCode = (typeof ASSET_STATUS_CODES)[number];

export const PRODUCT_TABS = [
  'identification',
  'commercial',
  'visual',
  'technical',
  'compliance',
  'logistics',
  'specifications',
] as const;
export type ProductTab = (typeof PRODUCT_TABS)[number];

/** Grupos de assets (tabla `asset_types.group_code`) y la pestaña donde se editan. */
export const ASSET_GROUPS = {
  technical: 'technical',
  commercial: 'commercial',
  sustainability: 'compliance',
  manuals: 'specifications',
  marketing: 'visual',
  visual: 'visual',
} as const satisfies Record<string, ProductTab>;
export type AssetGroupCode = keyof typeof ASSET_GROUPS;

/** Qué se puede subir para cada tipo (el resto: solo enlace). */
export const UPLOAD_KINDS = [
  'image',
  'pdf',
  'cad',
  'revit',
  'sketchup',
  'ifc',
  'model3d',
  'zip',
] as const;
export type UploadKind = (typeof UPLOAD_KINDS)[number];

/**
 * Tipos de asset (filas de `asset_types`, migración 0006). Estándares de la industria:
 * diseño técnico, documentos comerciales, sostenibilidad, manuales y marketing.
 */
export const ASSET_TYPES = {
  dwg: { group: 'technical', upload: ['cad', 'zip'] },
  dwg_3d: { group: 'technical', upload: ['cad', 'zip'] },
  revit: { group: 'technical', upload: ['revit', 'zip'] },
  sketchup: { group: 'technical', upload: ['sketchup', 'zip'] },
  bim: { group: 'technical', upload: ['ifc', 'zip'] },
  cet: { group: 'technical', upload: ['zip'] },
  tear_sheet: { group: 'commercial', upload: ['pdf'] },
  price_list: { group: 'commercial', upload: ['pdf'] },
  com_col_form: { group: 'commercial', upload: ['pdf'] },
  freight_program: { group: 'commercial', upload: ['pdf'] },
  warranty: { group: 'commercial', upload: ['pdf'] },
  epd: { group: 'sustainability', upload: ['pdf'] },
  sustainability_cert: { group: 'sustainability', upload: ['pdf'] },
  recycling_instructions: { group: 'sustainability', upload: ['pdf'] },
  manual: { group: 'manuals', upload: ['pdf'] },
  disassembly_instructions: { group: 'manuals', upload: ['pdf'] },
  hi_res_images: { group: 'marketing', upload: ['image', 'zip'] },
  presentation: { group: 'marketing', upload: ['pdf'] },
  video: { group: 'marketing', upload: [] },
  white_bg_photo: { group: 'visual', upload: ['image'] },
  '3d_model': { group: 'visual', upload: ['model3d', 'zip'] },
} as const satisfies Record<string, { group: AssetGroupCode; upload: readonly UploadKind[] }>;
export type AssetTypeCode = keyof typeof ASSET_TYPES;
export const ASSET_TYPE_CODES = Object.keys(ASSET_TYPES) as AssetTypeCode[];

export const assetTypesOfTab = (tab: ProductTab): AssetTypeCode[] =>
  ASSET_TYPE_CODES.filter((code) => ASSET_GROUPS[ASSET_TYPES[code].group] === tab);

/** Familias de certificación que pide el catálogo (agrupan los códigos de la tabla). */
export const CERTIFICATION_FAMILIES = {
  ansi_bifma: ['ANSI_BIFMA_X5_1', 'ANSI_BIFMA_X5_5', 'ANSI_BIFMA_X5_9', 'ANSI_BIFMA_X7_1'],
  level: ['LEVEL_1', 'LEVEL_2', 'LEVEL_3'],
  greenguard: ['GREENGUARD', 'GREENGUARD_GOLD'],
  cal_117: ['CAL_117', 'TB_117_2013'],
  baa: ['BAA'],
  taa: ['TAA'],
} as const satisfies Record<string, readonly CertificationCode[]>;

/** Hasta 3 variantes estándar por producto, con hasta 3 opciones (tela / color / pata). */
export const MAX_VARIANTS = 3;
export const MAX_VARIANT_OPTIONS = 3;
export const VARIANT_OPTION_PRESETS = ['fabric', 'color', 'leg'] as const;

/* ───────────────────────── Piezas ───────────────────────── */

/** Texto opcional: '' → null (= pendiente). */
export const nullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => (v === '' ? null : v));

export const nullableInt = (min: number, max: number) =>
  z.number().int().min(min).max(max).nullable();

export const money = z
  .number()
  .min(0)
  .max(10_000_000)
  .refine((n) => Math.round(n * 100) === Number((n * 100).toFixed(6)), 'max 2 decimals');

/** https://… o archivo subido a este sitio (/api/assets/…). Nada de http:, javascript:, etc. */
export const assetUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .regex(/^(https:\/\/[^\s"'<>]+|\/api\/assets\/[a-z0-9-]+\/[a-z0-9.-]+)$/);

export const skuSchema = firstProductSchema.shape.sku;

export const codeSchema = z
  .string()
  .trim()
  .regex(/^[a-z0-9_]{1,64}$/);

/* ───────────────────────── Pestañas ───────────────────────── */

export const identificationTabSchema = z.object({
  sku: skuSchema,
  name: z.string().trim().min(2).max(160),
  officeCategory: codeSchema,
  type: nullableText(64),
  style: nullableText(64),
  collectionCode: nullableText(64),
  /** Publicar = active. Archivar se hace con `archive` (discontinued), no desde aquí. */
  status: z.enum(['draft', 'active']),
});

export const commercialTabSchema = z
  .object({
    basePrice: money,
    currency: z.enum(CURRENCY_CODES),
    enterpriseThreshold: z.number().int().min(1).max(100_000),
    availability: z.enum(AVAILABILITY_CODES),
    leadTimeWeeks: nullableInt(0, 104),
    quickship: z.boolean().nullable(),
    quickshipLeadTimeDays: nullableInt(1, 365),
    baaTaaCompliant: z.boolean().nullable(),
    directPurchaseEnabled: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (v.quickship === true && v.quickshipLeadTimeDays === null) {
      ctx.addIssue({ code: 'custom', path: ['quickshipLeadTimeDays'], message: 'required' });
    }
    if (v.quickship !== true && v.quickshipLeadTimeDays !== null) {
      ctx.addIssue({ code: 'custom', path: ['quickshipLeadTimeDays'], message: 'quickship_off' });
    }
  });

const optionKey = z.string().regex(/^[a-z][A-Za-z0-9_]{0,31}$/);
const optionValue = z.union([z.string().trim().min(1).max(80), z.number(), z.boolean()]);

export const variantSchema = z.object({
  id: z.uuid().optional(),
  options: z.record(optionKey, optionValue).refine((o) => {
    const n = Object.keys(o).length;
    return n >= 1 && n <= MAX_VARIANT_OPTIONS;
  }, 'options_count'),
  priceDelta: z.number().min(-1_000_000).max(1_000_000),
  imageUrl: assetUrlSchema.nullable(),
  available: z.boolean(),
});

const sortedJson = (o: Record<string, unknown>) =>
  JSON.stringify(
    Object.keys(o)
      .sort()
      .map((k) => [k, o[k]]),
  );

export const visualTabSchema = z.object({
  mainImageUrl: assetUrlSchema.nullable(),
  variants: z
    .array(variantSchema)
    .max(MAX_VARIANTS)
    .refine(
      (vs) => new Set(vs.map((v) => sortedJson(v.options))).size === vs.length,
      'duplicate_variant',
    ),
});

const dimensionValue = z.union([
  z.number().positive().max(10_000),
  z.tuple([z.number().positive().max(10_000), z.number().positive().max(10_000)]),
]);

export const heightRangeSchema = z.union([
  z
    .object({ minIn: z.number().positive().max(200), maxIn: z.number().positive().max(200) })
    .refine((r) => r.maxIn >= r.minIn, 'range'),
  z.object({ adjustable: z.literal(false) }),
]);

export const technicalTabSchema = z
  .object({
    /** p. ej. { widthIn: 27, heightIn: [38, 43] } (pulgadas; un par = rango). */
    dimensions: z
      .record(z.string().regex(/^[a-z][A-Za-z]{0,30}In$/), dimensionValue)
      .refine((d) => Object.keys(d).length <= 12, 'too_many')
      .nullable(),
    materials: z
      .record(z.string().trim().min(1).max(40), z.string().trim().min(1).max(120))
      .refine((m) => Object.keys(m).length <= 12, 'too_many')
      .nullable(),
    weightCapacityLbs: nullableInt(1, 10_000),
    heightRange: heightRangeSchema.nullable(),
    cableManagement: z.boolean().nullable(),
    cableManagementType: nullableText(120),
  })
  .superRefine((v, ctx) => {
    if (v.cableManagement !== true && v.cableManagementType !== null) {
      ctx.addIssue({ code: 'custom', path: ['cableManagementType'], message: 'cable_off' });
    }
  });

export const certificationInputSchema = z
  .object({
    standard: z.enum(CERTIFICATION_CODES),
    status: z.enum(CERTIFICATION_STATUS_CODES),
    documentUrl: assetUrlSchema.nullable(),
  })
  .superRefine((v, ctx) => {
    if (v.status === 'certified' && v.documentUrl === null) {
      ctx.addIssue({ code: 'custom', path: ['documentUrl'], message: 'required' });
    }
  });

export const complianceTabSchema = z.object({
  certifications: z
    .array(certificationInputSchema)
    .max(CERTIFICATION_CODES.length)
    .refine((cs) => new Set(cs.map((c) => c.standard)).size === cs.length, 'duplicate'),
});

export const swatchSchema = z.object({
  name: z.string().trim().min(1).max(80),
  code: nullableText(40),
});

export const logisticsTabSchema = z
  .object({
    acceptsCom: z.boolean(),
    comMinYards: z.number().min(0.01).max(9999.99).nullable(),
    comExtraLeadTimeDays: nullableInt(0, 365),
    /** null = pendiente; [] = no ofrece swatches. */
    swatches: z.array(swatchSchema).max(50).nullable(),
  })
  .superRefine((v, ctx) => {
    if (!v.acceptsCom) {
      if (v.comMinYards !== null) {
        ctx.addIssue({ code: 'custom', path: ['comMinYards'], message: 'com_off' });
      }
      if (v.comExtraLeadTimeDays !== null) {
        ctx.addIssue({ code: 'custom', path: ['comExtraLeadTimeDays'], message: 'com_off' });
      }
    }
  });

export const specificationsTabSchema = z.object({
  warrantyYears: nullableInt(0, 99),
  countryOfOrigin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/)
    .nullable(),
  terms: nullableText(2000),
  moq: nullableInt(1, 1_000_000),
  packaging: nullableText(500),
  installationRequired: z.boolean().nullable(),
  careNotes: nullableText(2000),
  /** Medidas personalizadas (made to measure). */
  madeToMeasure: z.boolean(),
});

export const assetSlotSchema = z
  .object({
    type: z.enum(ASSET_TYPE_CODES as [AssetTypeCode, ...AssetTypeCode[]]),
    url: assetUrlSchema.nullable(),
    status: z.enum(ASSET_STATUS_CODES),
    fileName: nullableText(200),
    effectiveDate: z.iso.date().nullable(),
  })
  .superRefine((v, ctx) => {
    if (v.status === 'available' && v.url === null) {
      ctx.addIssue({ code: 'custom', path: ['url'], message: 'required' });
    }
    if (v.type !== 'price_list' && v.effectiveDate !== null) {
      ctx.addIssue({ code: 'custom', path: ['effectiveDate'], message: 'price_list_only' });
    }
    if (v.type === 'price_list' && v.status === 'available' && v.effectiveDate === null) {
      ctx.addIssue({ code: 'custom', path: ['effectiveDate'], message: 'required' });
    }
    if (v.type === 'video' && v.url !== null && !v.url.startsWith('https://')) {
      ctx.addIssue({ code: 'custom', path: ['url'], message: 'link_only' });
    }
  });

/* ───────────────────────── Formulario completo ───────────────────────── */

export const productFormSchema = z.object({
  identification: identificationTabSchema,
  commercial: commercialTabSchema,
  visual: visualTabSchema,
  technical: technicalTabSchema,
  compliance: complianceTabSchema,
  logistics: logisticsTabSchema,
  specifications: specificationsTabSchema,
  assets: z
    .array(assetSlotSchema)
    .max(ASSET_TYPE_CODES.length)
    .refine((as) => new Set(as.map((a) => a.type)).size === as.length, 'duplicate'),
});
export type ProductForm = z.output<typeof productFormSchema>;
export type ProductFormInput = z.input<typeof productFormSchema>;
export type AssetSlot = z.output<typeof assetSlotSchema>;
export type VariantInput = z.output<typeof variantSchema>;

export const createProductInputSchema = productFormSchema;

export const updateProductInputSchema = z.object({
  id: z.uuid(),
  /** Concurrencia optimista: el updated_at que vio el formulario. */
  expectedUpdatedAt: z.iso.datetime({ offset: true }),
  data: productFormSchema,
});

const triState = z.enum(['yes', 'no', 'pending']);
export type TriState = z.infer<typeof triState>;

export const productListInputSchema = z.object({
  query: z.string().trim().max(120).optional(),
  officeCategory: codeSchema.optional(),
  type: z.string().trim().max(64).optional(),
  status: z.enum(PRODUCT_STATUS_CODES).optional(),
  quickship: triState.optional(),
  baaTaa: triState.optional(),
  limit: z.number().int().min(1).max(2000).default(1000),
});

export const productIdInputSchema = z.object({ id: z.uuid() });

/* ───────────────────────── Funciones ───────────────────────── */

export const triStateOf = (value: boolean | null): TriState =>
  value === null ? 'pending' : value ? 'yes' : 'no';

/** Formulario vacío para "Nuevo producto" (moneda y umbral del tenant). */
export function emptyProductForm(defaults: {
  currency: (typeof CURRENCY_CODES)[number];
  enterpriseThreshold?: number;
  officeCategory?: string;
}): ProductForm {
  return {
    identification: {
      sku: '',
      name: '',
      officeCategory: defaults.officeCategory ?? '',
      type: null,
      style: null,
      collectionCode: null,
      status: 'draft',
    },
    commercial: {
      basePrice: 0,
      currency: defaults.currency,
      enterpriseThreshold: defaults.enterpriseThreshold ?? DEFAULT_ENTERPRISE_THRESHOLD,
      availability: 'made_to_order',
      leadTimeWeeks: null,
      quickship: null,
      quickshipLeadTimeDays: null,
      baaTaaCompliant: null,
      directPurchaseEnabled: false,
    },
    visual: { mainImageUrl: null, variants: [] },
    technical: {
      dimensions: null,
      materials: null,
      weightCapacityLbs: null,
      heightRange: null,
      cableManagement: null,
      cableManagementType: null,
    },
    compliance: { certifications: [] },
    logistics: { acceptsCom: false, comMinYards: null, comExtraLeadTimeDays: null, swatches: null },
    specifications: {
      warrantyYears: null,
      countryOfOrigin: null,
      terms: null,
      moq: null,
      packaging: null,
      installationRequired: null,
      careNotes: null,
      madeToMeasure: false,
    },
    assets: [],
  };
}

/**
 * Campos del formulario que pueden quedar pendientes → columna de la base. Es el mismo
 * criterio que la columna generada `pending_fields` (un test verifica la paridad).
 */
export const PENDABLE_FIELD_PATHS = {
  'identification.type': { table: 'products', column: 'type' },
  'identification.style': { table: 'products', column: 'style' },
  'identification.collectionCode': { table: 'products', column: 'collection_code' },
  'commercial.leadTimeWeeks': { table: 'products', column: 'lead_time_weeks' },
  'visual.mainImageUrl': { table: 'products', column: 'main_image_url' },
  'commercial.quickship': { table: 'product_specs', column: 'quickship' },
  'commercial.baaTaaCompliant': { table: 'product_specs', column: 'baa_taa_compliant' },
  'technical.dimensions': { table: 'product_specs', column: 'dimensions_json' },
  'technical.materials': { table: 'product_specs', column: 'materials_json' },
  'technical.weightCapacityLbs': { table: 'product_specs', column: 'weight_capacity_lbs' },
  'technical.heightRange': { table: 'product_specs', column: 'adjustable_height_range' },
  'technical.cableManagement': { table: 'product_specs', column: 'cable_management' },
  'technical.cableManagementType': { table: 'product_specs', column: 'cable_management_type' },
  'specifications.warrantyYears': { table: 'product_specs', column: 'warranty_years' },
  'specifications.countryOfOrigin': { table: 'product_specs', column: 'country_of_origin' },
  'specifications.terms': { table: 'product_specs', column: 'terms' },
  'specifications.moq': { table: 'product_specs', column: 'moq' },
  'specifications.packaging': { table: 'product_specs', column: 'packaging_json' },
  'specifications.installationRequired': {
    table: 'product_specs',
    column: 'installation_required',
  },
  'specifications.careNotes': { table: 'product_specs', column: 'care_notes' },
  'logistics.swatches': { table: 'product_com', column: 'swatches_json' },
  'logistics.comMinYards': { table: 'product_com', column: 'min_yards' },
  'logistics.comExtraLeadTimeDays': { table: 'product_com', column: 'extra_lead_time_days' },
} as const;
export type PendableFieldPath = keyof typeof PENDABLE_FIELD_PATHS;

const isEmpty = (v: unknown) =>
  v === null || v === undefined || (typeof v === 'string' && v.trim() === '');

/**
 * Rutas del formulario que hoy están "pendiente / solicitar al fabricante". Espejo en el
 * cliente de la columna generada (para mostrar el estado mientras se edita).
 */
export function pendingPaths(form: ProductFormInput): Set<PendableFieldPath> {
  const out = new Set<PendableFieldPath>();
  const get = (path: string): unknown =>
    path
      .split('.')
      .reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], form);
  for (const path of Object.keys(PENDABLE_FIELD_PATHS) as PendableFieldPath[]) {
    if (path === 'technical.cableManagementType') {
      if (form.technical.cableManagement === true && isEmpty(get(path))) out.add(path);
    } else if (path === 'logistics.comMinYards' || path === 'logistics.comExtraLeadTimeDays') {
      if (form.logistics.acceptsCom && isEmpty(get(path))) out.add(path);
    } else if (isEmpty(get(path))) {
      out.add(path);
    }
  }
  return out;
}

/** Slots de assets: todos los tipos; los que faltan quedan como pendientes. */
export function assetSlots(assets: readonly AssetSlot[]): AssetSlot[] {
  const byType = new Map(assets.map((a) => [a.type, a]));
  return ASSET_TYPE_CODES.map(
    (type) =>
      byType.get(type) ?? {
        type,
        url: null,
        status: 'pending',
        fileName: null,
        effectiveDate: null,
      },
  );
}

/** `product_specs.status`: complete cuando están los campos obligatorios de la ficha. */
export function deriveSpecStatus(form: ProductForm): 'complete' | 'pending' {
  const required = [
    form.technical.dimensions,
    form.technical.materials,
    form.specifications.warrantyYears,
    form.specifications.countryOfOrigin,
    form.specifications.installationRequired,
    form.technical.cableManagement,
    form.commercial.quickship,
    form.commercial.baaTaaCompliant,
  ];
  return required.every((v) => v !== null) ? 'complete' : 'pending';
}

/** Pestaña donde está un error de validación (para saltar a ella al guardar). */
export function tabOfErrorPath(path: string, form: ProductFormInput): ProductTab | null {
  const [head, index] = path.split('.');
  if ((PRODUCT_TABS as readonly string[]).includes(head ?? '')) return head as ProductTab;
  if (head === 'assets') {
    const type = form.assets[Number(index)]?.type;
    return type ? ASSET_GROUPS[ASSET_TYPES[type].group] : null;
  }
  return null;
}
