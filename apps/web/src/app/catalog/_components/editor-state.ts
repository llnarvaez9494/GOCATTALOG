import {
  assetSlots,
  emptyProductForm,
  productFormSchema,
  tabOfErrorPath,
  type AssetSlot,
  type ProductForm,
  type ProductTab,
} from '@gocattalog/domain';

import type { KeyValueRow } from './form-bits';

/**
 * Estado del formulario mientras se edita. Es el `ProductForm` del dominio salvo en lo que
 * se edita por filas (dimensiones, materiales, opciones de variante, swatches) o por modo
 * (rango de altura). `toForm` lo convierte para validarlo con el esquema Zod compartido.
 */
export interface EditorVariant {
  id?: string | undefined;
  options: KeyValueRow[];
  priceDelta: number | null;
  imageUrl: string | null;
  available: boolean;
}

export type HeightMode = 'pending' | 'adjustable' | 'fixed';
export type SwatchMode = 'pending' | 'none' | 'list';

export interface EditorState {
  identification: ProductForm['identification'];
  commercial: ProductForm['commercial'];
  visual: { mainImageUrl: string | null; variants: EditorVariant[] };
  technical: {
    dimensions: KeyValueRow[];
    materials: KeyValueRow[];
    weightCapacityLbs: number | null;
    height: { mode: HeightMode; min: number | null; max: number | null };
    cableManagement: boolean | null;
    cableManagementType: string | null;
  };
  compliance: ProductForm['compliance'];
  logistics: {
    acceptsCom: boolean;
    comMinYards: number | null;
    comExtraLeadTimeDays: number | null;
    swatchMode: SwatchMode;
    swatches: { name: string; code: string }[];
  };
  specifications: ProductForm['specifications'];
  /** Siempre los 21 tipos: los que no tienen archivo quedan "pendiente". */
  assets: AssetSlot[];
}

const rowsOf = (record: Record<string, unknown> | null): KeyValueRow[] =>
  Object.entries(record ?? {}).map(([key, value]) => ({
    key,
    value: Array.isArray(value) ? value.join('-') : String(value),
  }));

export function fromForm(form: ProductForm): EditorState {
  const height = form.technical.heightRange;
  return {
    identification: form.identification,
    commercial: form.commercial,
    visual: {
      mainImageUrl: form.visual.mainImageUrl,
      variants: form.visual.variants.map((v) => ({
        id: v.id,
        options: rowsOf(v.options),
        priceDelta: v.priceDelta,
        imageUrl: v.imageUrl,
        available: v.available,
      })),
    },
    technical: {
      dimensions: rowsOf(form.technical.dimensions),
      materials: rowsOf(form.technical.materials),
      weightCapacityLbs: form.technical.weightCapacityLbs,
      height:
        height === null
          ? { mode: 'pending', min: null, max: null }
          : 'adjustable' in height
            ? { mode: 'fixed', min: null, max: null }
            : { mode: 'adjustable', min: height.minIn, max: height.maxIn },
      cableManagement: form.technical.cableManagement,
      cableManagementType: form.technical.cableManagementType,
    },
    compliance: form.compliance,
    logistics: {
      acceptsCom: form.logistics.acceptsCom,
      comMinYards: form.logistics.comMinYards,
      comExtraLeadTimeDays: form.logistics.comExtraLeadTimeDays,
      swatchMode:
        form.logistics.swatches === null
          ? 'pending'
          : form.logistics.swatches.length === 0
            ? 'none'
            : 'list',
      swatches: (form.logistics.swatches ?? []).map((s) => ({ name: s.name, code: s.code ?? '' })),
    },
    specifications: form.specifications,
    assets: assetSlots(form.assets),
  };
}

export const emptyEditorState = (defaults: Parameters<typeof emptyProductForm>[0]) =>
  fromForm(emptyProductForm(defaults));

/** "38-43" → [38, 43]; "27" → 27; otra cosa → NaN (lo rechaza la validación). */
function dimensionValue(raw: string): number | [number, number] {
  const range = /^\s*([\d.]+)\s*[-–]\s*([\d.]+)\s*$/.exec(raw);
  if (range) return [Number(range[1]), Number(range[2])];
  return raw.trim() === '' ? Number.NaN : Number(raw);
}

const recordOf = <V>(rows: KeyValueRow[], value: (raw: string) => V) => {
  const filled = rows.filter((r) => r.key.trim() !== '' || r.value.trim() !== '');
  return filled.length === 0
    ? null
    : Object.fromEntries(filled.map((r) => [r.key.trim(), value(r.value)]));
};

const nanIfNull = (n: number | null) => (n === null ? Number.NaN : n);

/** Estado del editor → datos para el esquema Zod / la API. */
export function toForm(s: EditorState): ProductForm {
  return {
    identification: s.identification,
    commercial: { ...s.commercial, basePrice: s.commercial.basePrice },
    visual: {
      mainImageUrl: s.visual.mainImageUrl,
      variants: s.visual.variants.map((v) => ({
        ...(v.id ? { id: v.id } : {}),
        options: recordOf(v.options, (raw) => raw.trim()) ?? {},
        priceDelta: v.priceDelta ?? 0,
        imageUrl: v.imageUrl,
        available: v.available,
      })),
    },
    technical: {
      dimensions: recordOf(s.technical.dimensions, dimensionValue),
      materials: recordOf(s.technical.materials, (raw) => raw.trim()),
      weightCapacityLbs: s.technical.weightCapacityLbs,
      heightRange:
        s.technical.height.mode === 'pending'
          ? null
          : s.technical.height.mode === 'fixed'
            ? { adjustable: false }
            : {
                minIn: nanIfNull(s.technical.height.min),
                maxIn: nanIfNull(s.technical.height.max),
              },
      cableManagement: s.technical.cableManagement,
      cableManagementType:
        s.technical.cableManagement === true ? s.technical.cableManagementType : null,
    },
    compliance: s.compliance,
    logistics: {
      acceptsCom: s.logistics.acceptsCom,
      comMinYards: s.logistics.acceptsCom ? s.logistics.comMinYards : null,
      comExtraLeadTimeDays: s.logistics.acceptsCom ? s.logistics.comExtraLeadTimeDays : null,
      swatches:
        s.logistics.swatchMode === 'pending'
          ? null
          : s.logistics.swatchMode === 'none'
            ? []
            : s.logistics.swatches.map((w) => ({
                name: w.name,
                code: w.code.trim() === '' ? null : w.code,
              })),
    },
    specifications: s.specifications,
    assets: s.assets,
  };
}

export type ErrorMap = Record<string, string>;

/** Clave de traducción (catalog.errors.*) para un problema de validación. */
function errorKey(path: string, code: string, message: string): string {
  if (message === 'required') {
    if (path.endsWith('quickshipLeadTimeDays')) return 'quickshipDays';
    if (path.endsWith('documentUrl')) return 'certDocument';
    if (path.endsWith('effectiveDate')) return 'effectiveDate';
    if (path.startsWith('assets.')) return 'assetUrl';
    return 'required';
  }
  if (message === 'duplicate_variant') return 'duplicateVariant';
  if (message === 'options_count' || path.includes('.options')) return 'variantOptions';
  if (message === 'range') return 'range';
  if (path.endsWith('.sku')) return 'sku';
  if (/(Url|\.url)$/.test(path)) return 'url';
  if (code === 'too_small' && path.endsWith('.name')) return 'required';
  return 'invalid';
}

/** Valida con el esquema compartido. Devuelve errores por ruta (o null si es válido). */
export function validate(s: EditorState): { data: ProductForm | null; errors: ErrorMap } {
  const form = toForm(s);
  const parsed = productFormSchema.safeParse(form);
  if (parsed.success) return { data: parsed.data, errors: {} };
  const errors: ErrorMap = {};
  for (const issue of parsed.error.issues) {
    const path = issue.path.map(String).join('.');
    errors[path] ??= errorKey(path, issue.code, issue.message);
  }
  return { data: null, errors };
}

/** Primer error bajo un prefijo de ruta (p. ej. 'technical.dimensions'). */
export const errorAt = (errors: ErrorMap, prefix: string): string | undefined => {
  if (errors[prefix]) return errors[prefix];
  const key = Object.keys(errors).find((k) => k.startsWith(`${prefix}.`));
  return key ? errors[key] : undefined;
};

export function errorsByTab(errors: ErrorMap, s: EditorState): Partial<Record<ProductTab, number>> {
  const form = toForm(s);
  const out: Partial<Record<ProductTab, number>> = {};
  for (const path of Object.keys(errors)) {
    const tab = tabOfErrorPath(path, form);
    if (tab) out[tab] = (out[tab] ?? 0) + 1;
  }
  return out;
}
