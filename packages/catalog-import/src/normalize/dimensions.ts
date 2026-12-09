import type { ImportWarning } from '@gocattalog/domain';

import { normalizeLabel, unifyDashes } from '../text';

/**
 * Medidas → `{ widthIn: 27, heightIn: [38, 43] }` en pulgadas (un par = rango). Entiende
 * "W 27 x D 26 x H 38-43 in", 27"W x 26"D x 38"H, "Ancho 70 x Fondo 60 x Alto 75 cm" y
 * "27 x 26 x 38" (sin etiquetas: se asume ancho × fondo × alto y se avisa).
 */
export type DimensionValue = number | [number, number];

export interface ParsedDimensions {
  dimensions: Record<string, DimensionValue>;
  /** Altura ajustable (si la altura es un rango). */
  heightRange: { minIn: number; maxIn: number } | null;
  warnings: ImportWarning[];
}

const KEYS: readonly (readonly [RegExp, string])[] = [
  [
    /^(sh|seat height|seat h|altura (?:del |de )?asiento|hauteur d assise|hauteur assise)$/,
    'seatHeightIn',
  ],
  [/^(w|width|wide|ancho|largeur|l|larg)$/, 'widthIn'],
  [/^(d|depth|deep|fondo|profundidad|profondeur|p|prof)$/, 'depthIn'],
  [/^(h|height|high|alto|altura|hauteur|ht)$/, 'heightIn'],
  [/^(dia|diam|diameter|diametro|diametre|o)$/, 'diameterIn'],
  [/^(len|length|largo|longueur)$/, 'lengthIn'],
];
const ORDER = ['widthIn', 'depthIn', 'heightIn'];

const keyOf = (label: string) => {
  const n = normalizeLabel(label);
  return n ? (KEYS.find(([re]) => re.test(n))?.[1] ?? null) : null;
};

const NUM = String.raw`(\d+(?:[.,]\d+)?)`;
const PART = new RegExp(
  String.raw`^(?:([A-Za-zÀ-ÿ. ]{1,24}?)\s*[:=]?\s*)?` + // etiqueta antes
    NUM +
    String.raw`\s*(?:"|''|in\b|inch(?:es)?\b|cm\b|mm\b)?\s*(?:(?:-|to|a|à)\s*` +
    NUM +
    String.raw`\s*(?:"|''|in\b|inch(?:es)?\b|cm\b|mm\b)?)?\s*([A-Za-zÀ-ÿ. ]{1,24})?$`, // etiqueta después
  'i',
);

const toNumber = (s: string) => Number(s.replace(',', '.'));

export function parseDimensions(text: string | null | undefined): ParsedDimensions | null {
  if (!text) return null;
  const clean = unifyDashes(text).replace(/[″”“]/g, '"').replace(/[′’]/g, "'").trim();
  if (!clean) return null;
  const warnings: ImportWarning[] = [];
  const unit = /\bmm\b/i.test(clean) ? 'mm' : /\bcm\b/i.test(clean) ? 'cm' : 'in';
  const factor = unit === 'mm' ? 1 / 25.4 : unit === 'cm' ? 1 / 2.54 : 1;
  if (unit !== 'in') warnings.push('converted_from_cm');
  const conv = (n: number) => Math.round(n * factor * 10) / 10;

  const parts = clean
    .split(/\s*×\s*|\s+x\s+|(?<=[\d"'])\s*x\s*(?=[\dA-Za-z])|\s*;\s*|,\s+|\s*\|\s*/i)
    .map((p) => p.trim())
    .filter(Boolean);
  const dims: Record<string, DimensionValue> = {};
  const unlabeled: DimensionValue[] = [];
  for (const part of parts) {
    const m = PART.exec(part);
    if (!m) continue;
    const [, before, a, b, after] = m;
    if (!a) continue;
    const lo = conv(toNumber(a));
    const hi = b ? conv(toNumber(b)) : null;
    if (!(lo > 0) || lo > 10_000 || (hi !== null && (!(hi > 0) || hi > 10_000))) continue;
    const value: DimensionValue =
      hi !== null && hi !== lo ? [Math.min(lo, hi), Math.max(lo, hi)] : lo;
    const key = keyOf(before ?? '') ?? keyOf(after ?? '');
    if (key) {
      if (!(key in dims)) dims[key] = value;
    } else unlabeled.push(value);
  }
  if (Object.keys(dims).length === 0 && unlabeled.length >= 2 && unlabeled.length <= 3) {
    unlabeled.forEach((v, i) => {
      const key = ORDER[i];
      if (key) dims[key] = v;
    });
    warnings.push('dimensions_order_assumed');
  }
  if (Object.keys(dims).length === 0) return null;
  const h = dims.heightIn;
  return {
    dimensions: dims,
    heightRange: Array.isArray(h) ? { minIn: h[0], maxIn: h[1] } : null,
    warnings,
  };
}
