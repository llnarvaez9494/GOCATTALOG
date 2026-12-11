import { z } from 'zod';

import type { OfficeCategoryCode } from './vocabulary';

/**
 * Configurador de producto (Prompt 17). Reglas que comparten el servidor (validación, precio
 * que se guarda en la cotización) y la UI (selectores, precio en vivo, combinación inválida).
 *
 * Modelo: una CONFIGURACIÓN válida es una fila de `product_variants` disponible. Sus
 * `options_json` (clave → valor libre del fabricante) se normalizan a atributos del
 * configurador según la categoría (`frame` / `color` → "Color de estructura" en sillas, etc.).
 * Una selección que no coincide con ninguna variante disponible es una combinación inexistente.
 */

/* ───────── Atributos por categoría ───────── */

export type ConfigGroup = 'seating' | 'workstation' | 'table' | 'storage' | 'other';

export const CONFIG_GROUP_OF: Record<OfficeCategoryCode, ConfigGroup> = {
  task_seating: 'seating',
  executive_seating: 'seating',
  guest_seating: 'seating',
  lounge: 'seating',
  workstation: 'workstation',
  benching: 'workstation',
  meeting_table: 'table',
  private_office_desk: 'table',
  storage: 'storage',
  acoustic: 'other',
  accessory: 'other',
};

interface AttributeDef {
  /** Código estable del atributo (también la clave i18n `configurator.attr.<code>`). */
  code: string;
  /** Claves de `options_json` que significan este atributo (en minúsculas, sin `_`/`-`). */
  keys: readonly string[];
}

/** Selectores de cada grupo, en el orden en que se muestran (spec del Prompt 17). */
export const CONFIG_ATTRIBUTES: Record<ConfigGroup, readonly AttributeDef[]> = {
  // Sillas: Tela/Malla, Color de estructura, Altura, Apoyabrazos, Ruedas.
  seating: [
    { code: 'upholstery', keys: ['upholstery', 'material', 'seatmaterial', 'back'] },
    { code: 'frameColor', keys: ['framecolor', 'frame', 'color', 'shell'] },
    { code: 'height', keys: ['height', 'heighttype', 'seatheight'] },
    { code: 'arms', keys: ['arms', 'armrests', 'armrest'] },
    { code: 'casters', keys: ['casters', 'wheels'] },
  ],
  // Benching / workstation: Tamaño, Color de superficie, Panel divisorio, Cables, Monitor arm.
  workstation: [
    { code: 'size', keys: ['size', 'sizein', 'widthin', 'lengthft', 'seats'] },
    { code: 'surface', keys: ['surface', 'top', 'worksurface', 'finish', 'surfacecolor'] },
    { code: 'divider', keys: ['divider', 'panel', 'panelheightin', 'screen'] },
    { code: 'cables', keys: ['cables', 'cablemanagement'] },
    { code: 'monitorArm', keys: ['monitorarm', 'monitorarms'] },
  ],
  // Mesas: Forma, Tamaño, Base, Acabado.
  table: [
    { code: 'shape', keys: ['shape'] },
    { code: 'size', keys: ['size', 'sizein', 'widthin', 'lengthft', 'seats'] },
    { code: 'base', keys: ['base', 'legs', 'basetype'] },
    { code: 'finish', keys: ['finish', 'top', 'color', 'surface'] },
  ],
  // Storage: Color, Altura, Tipo de puerta, Cerradura.
  storage: [
    { code: 'color', keys: ['color', 'finish'] },
    { code: 'height', keys: ['height', 'heightin', 'drawers'] },
    { code: 'door', keys: ['door', 'doortype', 'doors'] },
    { code: 'lock', keys: ['lock', 'locking'] },
  ],
  other: [],
};

const keyOf = (k: string) => k.toLowerCase().replace(/[\s_-]/g, '');

/** Valor normalizado de una opción: texto en minúsculas; booleanos → yes/no. */
export function normalizeOptionValue(v: unknown): string | null {
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v === 'string' && v.trim() !== '') return v.trim().toLowerCase();
  return null;
}

/** Atributo del configurador al que pertenece una clave de `options_json`. */
export function attributeOf(group: ConfigGroup, rawKey: string): string {
  const k = keyOf(rawKey);
  const def = CONFIG_ATTRIBUTES[group].find((a) => a.keys.includes(k));
  // Claves que la categoría no prevé (p. ej. `grade`) siguen siendo seleccionables.
  return def ? def.code : `x:${rawKey}`;
}

export type ConfigAttrs = Record<string, string>;

/** `options_json` → atributos normalizados del configurador. */
export function normalizeVariantOptions(group: ConfigGroup, optionsJson: unknown): ConfigAttrs {
  const out: ConfigAttrs = {};
  if (!optionsJson || typeof optionsJson !== 'object' || Array.isArray(optionsJson)) return out;
  for (const [k, v] of Object.entries(optionsJson as Record<string, unknown>)) {
    const value = normalizeOptionValue(v);
    if (value === null) continue;
    const code = attributeOf(group, k);
    // Si dos claves caen en el mismo atributo, gana la primera (no se pisan valores).
    out[code] ??= value;
  }
  return out;
}

/** Valor de una variante que no define un atributo que otras sí definen. */
export const UNSET = '';

export interface ConfigVariant {
  id: string;
  attrs: ConfigAttrs;
  available: boolean;
}

export interface ConfigSelector {
  code: string;
  /** Valores posibles (entre las variantes disponibles), en orden estable. */
  values: string[];
}

/** Selectores a mostrar: los del grupo primero (en su orden), luego claves extra. */
export function buildSelectors(
  group: ConfigGroup,
  variants: readonly ConfigVariant[],
): ConfigSelector[] {
  const live = variants.filter((v) => v.available);
  const codes = new Set<string>();
  for (const v of live) for (const c of Object.keys(v.attrs)) codes.add(c);
  const ordered = [
    ...CONFIG_ATTRIBUTES[group].map((a) => a.code).filter((c) => codes.has(c)),
    ...[...codes].filter((c) => c.startsWith('x:')).sort(),
  ];
  return ordered
    .map((code) => {
      const values = [...new Set(live.map((v) => v.attrs[code] ?? UNSET))];
      values.sort((a, b) =>
        a === UNSET ? -1 : b === UNSET ? 1 : a.localeCompare(b, 'en', { numeric: true }),
      );
      return { code, values };
    })
    .filter((s) => s.values.length > 0);
}

/** Selección completa: un valor por selector (UNSET si la variante no define el atributo). */
export function selectionOf(selectors: readonly ConfigSelector[], v: ConfigVariant): ConfigAttrs {
  return Object.fromEntries(selectors.map((s) => [s.code, v.attrs[s.code] ?? UNSET]));
}

/** Variante DISPONIBLE que coincide exactamente con la selección (o null: no existe). */
export function findVariant<V extends ConfigVariant>(
  selectors: readonly ConfigSelector[],
  variants: readonly V[],
  selection: ConfigAttrs,
): V | null {
  return (
    variants.find(
      (v) =>
        v.available &&
        selectors.every((s) => (v.attrs[s.code] ?? UNSET) === (selection[s.code] ?? UNSET)),
    ) ?? null
  );
}

/**
 * Combinación más cercana a una selección inexistente:
 *  1. conserva el atributo que el diseñador acaba de cambiar (si alguna variante lo tiene);
 *  2. maximiza los atributos que coinciden con la selección;
 *  3. desempata por menor diferencia de precio y luego por orden del catálogo.
 */
export function nearestVariant<V extends ConfigVariant & { priceDelta: string }>(
  selectors: readonly ConfigSelector[],
  variants: readonly V[],
  selection: ConfigAttrs,
  changed?: string,
): V | null {
  const live = variants.filter((v) => v.available);
  if (live.length === 0) return null;
  const keep = changed
    ? live.filter((v) => (v.attrs[changed] ?? UNSET) === (selection[changed] ?? UNSET))
    : [];
  const pool = keep.length > 0 ? keep : live;
  const score = (v: V) =>
    selectors.filter((s) => (v.attrs[s.code] ?? UNSET) === (selection[s.code] ?? UNSET)).length;
  let best: V | null = null;
  for (const v of pool) {
    if (
      !best ||
      score(v) > score(best) ||
      (score(v) === score(best) && Math.abs(cents(v.priceDelta)) < Math.abs(cents(best.priceDelta)))
    ) {
      best = v;
    }
  }
  return best;
}

/* ───────── Precio, plazo y quick-ship de la configuración ───────── */

/** Dinero en centavos enteros (nunca flotantes). */
function cents(decimal: string | null | undefined): number {
  if (decimal === null || decimal === undefined) return 0;
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(decimal.trim());
  if (!m) return 0;
  const c = Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0'));
  return m[1] ? -c : c;
}
const money = (c: number) => (c / 100).toFixed(2);

export interface PriceBreakdown {
  base: string;
  variantDelta: string;
  /** Cargo del fabricante por COM (0 si no aplica o no lo informó). */
  comUpcharge: string;
  /** El fabricante acepta COM pero no informó si cobra extra. */
  comUpchargePending: boolean;
  unit: string;
}

/**
 * Precio unitario de la configuración actual:
 *   unit = base_price + price_delta(variante) + (COM activo ? cargo COM : 0), mínimo 0.
 */
export function configuredUnitPrice(input: {
  basePrice: string;
  priceDelta: string | null;
  com: boolean;
  comUpcharge: string | null;
}): PriceBreakdown {
  const base = cents(input.basePrice);
  const delta = cents(input.priceDelta);
  const upcharge = input.com ? cents(input.comUpcharge) : 0;
  return {
    base: money(base),
    variantDelta: money(delta),
    comUpcharge: money(upcharge),
    comUpchargePending: input.com && input.comUpcharge === null,
    unit: money(Math.max(0, base + delta + upcharge)),
  };
}

/** Días extra de COM → semanas extra (redondeo hacia arriba: nunca prometer de menos). */
export const comExtraWeeks = (days: number | null) =>
  days === null || days <= 0 ? 0 : Math.ceil(days / 7);

export interface ConfiguredLeadTime {
  /** Plazo publicado del producto ("6-8 semanas"); null = pendiente. */
  minWeeks: number | null;
  maxWeeks: number | null;
  /** Semanas extra por COM ("+2 por COM"); 0 sin COM. */
  comWeeks: number;
  /** COM activo pero el fabricante no informó los días extra. */
  comPending: boolean;
  /** Plazo total de la configuración. */
  totalMinWeeks: number | null;
  totalMaxWeeks: number | null;
}

export function configuredLeadTime(input: {
  minWeeks: number | null;
  maxWeeks: number | null;
  com: boolean;
  comExtraLeadTimeDays: number | null;
}): ConfiguredLeadTime {
  const comWeeks = input.com ? comExtraWeeks(input.comExtraLeadTimeDays) : 0;
  const max = input.maxWeeks ?? input.minWeeks;
  return {
    minWeeks: input.minWeeks,
    maxWeeks: max,
    comWeeks,
    comPending: input.com && input.comExtraLeadTimeDays === null,
    totalMinWeeks: input.minWeeks === null ? null : input.minWeeks + comWeeks,
    totalMaxWeeks: max === null ? null : max + comWeeks,
  };
}

/**
 * Quick-ship de la configuración: el producto debe ser quick-ship, la variante no debe
 * excluirlo (`product_variants.quickship = false`) y COM lo anula (tela del cliente = pedido
 * a medida).
 */
export const configuredQuickship = (input: {
  productQuickship: boolean | null;
  variantQuickship: boolean | null;
  com: boolean;
}) => input.productQuickship === true && input.variantQuickship !== false && !input.com;

/* ───────── Entrada del servidor ───────── */

export const MAX_CONFIG_ATTRIBUTES = 12;

/** Selección enviada por la UI: atributo → valor (el servidor la resuelve a una variante). */
export const configSelectionSchema = z
  .record(z.string().min(1).max(64), z.string().max(80))
  .refine((r) => Object.keys(r).length <= MAX_CONFIG_ATTRIBUTES, 'demasiados atributos');

export const configurationInputSchema = z.strictObject({
  selection: configSelectionSchema,
  /** COM: id de la foto de tela que el diseñador subió (configurator.uploadComFabric). */
  com: z.strictObject({ fabricId: z.uuid() }).nullable().optional(),
});
export type ConfigurationInput = z.infer<typeof configurationInputSchema>;

export const COM_FABRIC_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
/** Foto de tela (ya reducida en el navegador): base64 de hasta ~3 MB. */
export const COM_FABRIC_MAX_BASE64 = 4_000_000;
export const COM_FABRIC_MAX_EDGE = 768;

export const comFabricUploadInputSchema = z.strictObject({
  productId: z.uuid(),
  image: z.strictObject({
    mimeType: z.enum(COM_FABRIC_TYPES),
    base64: z.string().min(16).max(COM_FABRIC_MAX_BASE64),
  }),
});

export const configuratorGetInputSchema = z.object({
  productId: z.uuid(),
  /** Variante a preseleccionar (p. ej. la que eligió el Finder). */
  variantId: z.uuid().optional(),
});
