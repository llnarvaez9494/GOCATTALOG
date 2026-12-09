/**
 * Utilidades de color para el branding por tenant: parseo de colores CSS (hex, rgb(), oklch())
 * a sRGB y contraste WCAG 2.x. Sin dependencias: corre igual en servidor, navegador y tests.
 */

/** Color sRGB con canales en [0, 1]. */
export interface Rgb {
  r: number;
  g: number;
  b: number;
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const NUM = String.raw`[+-]?(?:\d+\.?\d*|\.\d+)`;
const RGB_RE = new RegExp(
  String.raw`^rgba?\(\s*(${NUM})(%?)\s*[\s,]\s*(${NUM})(%?)\s*[\s,]\s*(${NUM})(%?)\s*(?:[,/]\s*${NUM}%?\s*)?\)$`,
  'i',
);
const OKLCH_RE = new RegExp(
  String.raw`^oklch\(\s*(${NUM})(%?)\s+(${NUM})(%?)\s+(${NUM})(?:deg)?\s*(?:/\s*${NUM}%?\s*)?\)$`,
  'i',
);

function parseHex(value: string): Rgb | null {
  const match = HEX_RE.exec(value);
  const body = match?.[1];
  if (!body) return null;
  const full = body.length === 3 ? body.replace(/./g, (c) => c + c) : body;
  const n = Number.parseInt(full, 16);
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
}

function parseRgb(value: string): Rgb | null {
  const m = RGB_RE.exec(value);
  if (!m) return null;
  const channel = (raw: string | undefined, pct: string | undefined) => {
    const n = Number(raw);
    return clamp01(pct ? n / 100 : n / 255);
  };
  return { r: channel(m[1], m[2]), g: channel(m[3], m[4]), b: channel(m[5], m[6]) };
}

/** OKLCH → sRGB (Björn Ottosson). Fuera de gamut se recorta a [0, 1]. */
function parseOklch(value: string): Rgb | null {
  const m = OKLCH_RE.exec(value);
  if (!m) return null;
  const lightness = m[2] ? Number(m[1]) / 100 : Number(m[1]);
  const chroma = m[4] ? (Number(m[3]) / 100) * 0.4 : Number(m[3]);
  const hue = (Number(m[5]) * Math.PI) / 180;
  const a = chroma * Math.cos(hue);
  const b = chroma * Math.sin(hue);

  const l_ = lightness + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = lightness - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = lightness - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3;
  const mm = m_ ** 3;
  const s = s_ ** 3;

  const linear = {
    r: 4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s,
    g: -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s,
    b: -0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s,
  };
  const gamma = (c: number) =>
    clamp01(c <= 0.0031308 ? 12.92 * c : 1.055 * Math.max(c, 0) ** (1 / 2.4) - 0.055);
  return { r: gamma(linear.r), g: gamma(linear.g), b: gamma(linear.b) };
}

/** Parsea un color CSS soportado (hex, rgb()/rgba(), oklch()). null si no es válido. */
export function parseCssColor(value: string): Rgb | null {
  const v = value.trim();
  return parseHex(v) ?? parseRgb(v) ?? parseOklch(v);
}

export const isSupportedCssColor = (value: string) => parseCssColor(value) !== null;

/** Luminancia relativa WCAG 2.x. */
export function relativeLuminance({ r, g, b }: Rgb): number {
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** Razón de contraste WCAG 2.x entre dos colores (1 a 21). */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** AA para texto normal. */
export const WCAG_AA_NORMAL = 4.5;

/** sRGB → `rgb(r g b)` (sintaxis CSS moderna, enteros 0–255). */
export function toCssRgb({ r, g, b }: Rgb): string {
  const c = (n: number) => String(Math.round(clamp01(n) * 255));
  return `rgb(${c(r)} ${c(g)} ${c(b)})`;
}

/** sRGB → hex de 6 dígitos (para `<input type="color">`, que solo acepta ese formato). */
export function toHex({ r, g, b }: Rgb): string {
  const c = (n: number) =>
    Math.round(clamp01(n) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** Mezcla lineal en sRGB: t = 0 → a, t = 1 → b. */
export function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return { r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t };
}
