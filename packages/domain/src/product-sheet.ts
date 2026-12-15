import { z } from 'zod';

import { CERTIFICATION_FAMILIES } from './catalog';
import { configurationInputSchema } from './configurator';
import type { CertificationCode } from './vocabulary';

/**
 * Ficha de producto que ve el diseñador (Prompt 13). Reglas que comparten el servidor (precio,
 * campos pendientes, demanda) y la UI (badges, dibujo técnico).
 */

/** Precio en centavos enteros (nada de flotantes con dinero). */
const toCents = (decimal: string) => {
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(decimal.trim());
  if (!m) return Number.NaN;
  const cents = Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0'));
  return m[1] ? -cents : cents;
};
const fromCents = (cents: number) => (cents / 100).toFixed(2);

export interface PricedVariant {
  priceDelta: string;
  available: boolean;
}

/**
 * Precio "desde" EXACTO: el menor precio unitario configurable.
 *  1. Configuraciones = el producto base y cada variante DISPONIBLE (base + price_delta).
 *  2. Se toma el mínimo (nunca negativo).
 * Las variantes no disponibles no cuentan (no se pueden pedir).
 */
export function minConfiguredPrice(basePrice: string, variants: readonly PricedVariant[]): string {
  const base = toCents(basePrice);
  if (!Number.isFinite(base)) return '0.00';
  const prices = [
    base,
    ...variants
      .filter((v) => v.available)
      .map((v) => base + toCents(v.priceDelta))
      .filter((c) => Number.isFinite(c)),
  ];
  return fromCents(Math.max(0, Math.min(...prices)));
}

/** Campos de la ficha que el diseñador puede pedir al fabricante cuando faltan. */
export const SHEET_FIELDS = [
  'designer_name',
  'description',
  'key_features',
  'price_valid_until',
  'lead_time',
  'main_image',
  'ambient_photo',
  'video',
  'model_3d',
  'dimensions',
  'materials',
  'weight_capacity',
  'warranty',
  'country_of_origin',
  'moq',
  'com',
  'care_notes',
  'quickship',
  'baa_taa',
  'tear_sheet',
  'dwg',
  'revit',
  'price_list',
  'epd',
  'manual',
] as const;
export type SheetField = (typeof SHEET_FIELDS)[number];

export const productIdInputSchema = z.object({ productId: z.uuid() });
export const requestSheetFieldInputSchema = z.object({
  productId: z.uuid(),
  field: z.enum(SHEET_FIELDS),
});
export const MAX_QUOTE_QUANTITY = 10_000;
export const addToQuoteInputSchema = z.object({
  productId: z.uuid(),
  quantity: z.int().min(1).max(MAX_QUOTE_QUANTITY),
  /** Configuración elegida (Prompt 17). Obligatoria si el producto tiene variantes. */
  configuration: configurationInputSchema.optional(),
  /**
   * Desde el carrito ("Elegir variante", Prompt 21): la línea del MISMO producto en el borrador que
   * esta adición reemplaza (p. ej. la que no tenía variante). Se borra en la misma transacción.
   */
  replaceLineId: z.uuid().optional(),
});

/** Familia visible de cada certificación (el badge muestra la familia, no el código). */
export const CERTIFICATION_BADGES = [
  'bifma',
  'level',
  'greenguard',
  'cal_117',
  'baa',
  'taa',
] as const;
export type CertificationBadge = (typeof CERTIFICATION_BADGES)[number];
const FAMILY_BADGE: Record<keyof typeof CERTIFICATION_FAMILIES, CertificationBadge> = {
  ansi_bifma: 'bifma',
  level: 'level',
  greenguard: 'greenguard',
  cal_117: 'cal_117',
  baa: 'baa',
  taa: 'taa',
};
export function certificationBadgeOf(code: string): CertificationBadge | null {
  for (const [family, codes] of Object.entries(CERTIFICATION_FAMILIES)) {
    if ((codes as readonly CertificationCode[]).includes(code as CertificationCode)) {
      return FAMILY_BADGE[family as keyof typeof CERTIFICATION_FAMILIES];
    }
  }
  return null;
}

/** Medidas normalizadas (pulgadas). Altura puede ser rango (sillas regulables). */
export interface ProductDimensions {
  widthIn: number;
  depthIn: number;
  heightIn: { min: number; max: number };
  seatHeightIn: { min: number; max: number } | null;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
const range = (v: unknown): { min: number; max: number } | null => {
  const single = num(v);
  if (single !== null) return { min: single, max: single };
  if (Array.isArray(v) && v.length === 2) {
    const a = num(v[0]);
    const b = num(v[1]);
    if (a !== null && b !== null) return { min: Math.min(a, b), max: Math.max(a, b) };
  }
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const a = num(o.minIn);
    const b = num(o.maxIn);
    if (a !== null && b !== null) return { min: Math.min(a, b), max: Math.max(a, b) };
  }
  return null;
};

/** Lee `dimensions_json` (+ rango de altura regulable). null si faltan ancho, fondo o alto. */
export function parseDimensions(
  dimensionsJson: unknown,
  adjustableHeightRange?: unknown,
): ProductDimensions | null {
  if (!dimensionsJson || typeof dimensionsJson !== 'object') return null;
  const d = dimensionsJson as Record<string, unknown>;
  const widthIn = num(d.widthIn);
  const depthIn = num(d.depthIn);
  const heightIn = range(d.heightIn);
  if (widthIn === null || depthIn === null || heightIn === null) return null;
  const adjustable =
    adjustableHeightRange && typeof adjustableHeightRange === 'object'
      ? (adjustableHeightRange as Record<string, unknown>)
      : null;
  return {
    widthIn,
    depthIn,
    heightIn,
    seatHeightIn: adjustable && adjustable.adjustable !== false ? range(adjustable) : null,
  };
}

export const inchesToCm = (inches: number) => Math.round(inches * 2.54);
