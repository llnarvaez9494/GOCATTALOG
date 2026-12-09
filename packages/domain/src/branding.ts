import { z } from 'zod';

import {
  contrastRatio,
  isSupportedCssColor,
  mix,
  parseCssColor,
  toCssRgb,
  WCAG_AA_NORMAL,
  type Rgb,
} from './color';

/**
 * Branding de un tenant (columna `tenants.branding_json`). Es CONFIGURACIÓN: los componentes
 * nunca conocen colores ni logos de un cliente; leen tokens CSS que este módulo calcula.
 *
 * Cada campo se valida por separado: un valor inválido en la base se ignora (cae al token por
 * defecto) en vez de romper la interfaz o permitir inyección de CSS.
 */
const cssColor = z.string().trim().max(64).refine(isSupportedCssColor);

/** Nombres de familia tipográfica: letras, números, espacios, comas, comillas y guiones. */
const fontFamily = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[\p{L}\p{N} ,'"-]+$/u);

/** https://… o ruta absoluta del propio sitio. Sin comillas, paréntesis ni espacios (va en url()). */
const logoUrl = z
  .string()
  .trim()
  .max(2048)
  .regex(/^(https:\/\/|\/(?!\/))[^\s"'()\\<>]+$/);

const FIELDS = {
  primaryColor: cssColor,
  secondaryColor: cssColor,
  accentColor: cssColor,
  fontFamily,
  logoUrl,
} as const;

/** Validadores de cada campo de branding (los reutiliza el wizard de onboarding). */
export const brandingFieldSchemas = FIELDS;

export type BrandingField = keyof typeof FIELDS;
export type Branding = Partial<Record<BrandingField, string>>;

export const brandingSchema = z.object({
  primaryColor: cssColor.optional(),
  secondaryColor: cssColor.optional(),
  accentColor: cssColor.optional(),
  fontFamily: fontFamily.optional(),
  logoUrl: logoUrl.nullish(),
});

/** Lee `branding_json` tolerando basura: se queda solo con los campos válidos. */
export function parseBranding(json: unknown): Branding {
  if (typeof json !== 'object' || json === null) return {};
  const source = json as Record<string, unknown>;
  const out: Branding = {};
  for (const key of Object.keys(FIELDS) as BrandingField[]) {
    const parsed = FIELDS[key].safeParse(source[key]);
    if (parsed.success) out[key] = parsed.data;
  }
  return out;
}

/**
 * Neutros del tema. DEBEN coincidir con `packages/ui/src/styles/tokens.css` (lo verifica un
 * test): con ellos se elige el texto legible sobre cada color de marca.
 */
export const THEME_NEUTRALS = {
  background: 'oklch(1 0 0)',
  onDark: 'oklch(1 0 0)',
  onLight: 'oklch(0.205 0 0)',
} as const;

const neutral = (key: keyof typeof THEME_NEUTRALS) => {
  const rgb = parseCssColor(THEME_NEUTRALS[key]);
  if (!rgb) throw new Error(`THEME_NEUTRALS.${key} inválido`);
  return rgb;
};

/**
 * Texto legible (AA) sobre un fondo de marca: el neutro del tema de mayor contraste. En tonos
 * medios (p. ej. gris 50 %) ninguno llega a 4.5:1 y se usa negro o blanco puro: uno de los
 * dos siempre lo alcanza (el peor caso, luminancia ≈ 0.18, da ≈ 4.58:1).
 */
export function readableForeground(background: Rgb): string {
  const onDark = contrastRatio(background, neutral('onDark'));
  const onLight = contrastRatio(background, neutral('onLight'));
  const best = Math.max(onDark, onLight);
  if (best >= WCAG_AA_NORMAL)
    return onDark >= onLight ? THEME_NEUTRALS.onDark : THEME_NEUTRALS.onLight;
  const white = { r: 1, g: 1, b: 1 };
  const black = { r: 0, g: 0, b: 0 };
  return contrastRatio(background, white) >= contrastRatio(background, black)
    ? toCssRgb(white)
    : toCssRgb(black);
}

/**
 * Variante del color de marca usable como TEXTO sobre el fondo de la app con contraste AA:
 * si el color ya cumple se usa tal cual; si no, se oscurece lo mínimo necesario.
 */
export function accessibleTextColor(color: Rgb, original: string): string {
  const background = neutral('background');
  if (contrastRatio(color, background) >= WCAG_AA_NORMAL) return original;
  const black = { r: 0, g: 0, b: 0 };
  for (let t = 0.05; t <= 1; t += 0.05) {
    // Se mide el valor que de verdad se emite (rgb redondeado a enteros), no el exacto:
    // el redondeo puede bajar el contraste por debajo de 4.5:1.
    const css = toCssRgb(mix(color, black, t));
    const emitted = parseCssColor(css);
    if (emitted && contrastRatio(emitted, background) >= WCAG_AA_NORMAL) return css;
  }
  return toCssRgb(black);
}

/** Tokens CSS que el branding sobrescribe (los demás quedan con su valor por defecto). */
export type ThemeCssVars = Record<`--${string}`, string>;

const COLOR_TOKENS = [
  ['primaryColor', 'primary'],
  ['secondaryColor', 'secondary'],
  ['accentColor', 'accent'],
] as const;

/**
 * Branding → variables CSS. Para cada color de marca define:
 *  --color-X             el color tal cual (fondos)
 *  --color-X-foreground  texto legible encima (AA garantizado)
 *  --color-X-text        el color como texto sobre el fondo de la app (AA garantizado)
 * Además --font-family y --logo-url.
 */
export function brandingToCssVars(input: Branding): ThemeCssVars {
  const branding = parseBranding(input);
  const vars: ThemeCssVars = {};
  for (const [field, token] of COLOR_TOKENS) {
    const value = branding[field];
    const rgb = value ? parseCssColor(value) : null;
    if (!value || !rgb) continue;
    vars[`--color-${token}`] = value;
    vars[`--color-${token}-foreground`] = readableForeground(rgb);
    vars[`--color-${token}-text`] = accessibleTextColor(rgb, value);
  }
  if (branding.fontFamily) vars['--font-family'] = branding.fontFamily;
  if (branding.logoUrl) vars['--logo-url'] = `url("${branding.logoUrl}")`;
  return vars;
}
