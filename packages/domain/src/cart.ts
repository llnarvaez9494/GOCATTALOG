import { z } from 'zod';

import { emailSchema } from './auth';
import { MAX_QUOTE_QUANTITY } from './product-sheet';

/**
 * Carrito de cotización y checkout (Prompt 21). Reglas puras (sin I/O): totales en centavos,
 * umbral enterprise, estimado de instalación, Pre-submission Checker y elegibilidad de compra
 * directa. El servidor las vuelve a aplicar con datos vivos antes de enviar o cobrar.
 */

// ── Dinero: centavos enteros; numeric(12,2) solo en el borde de la base ──────────────────────

/** Máximo de numeric(12,2) en centavos. */
export const MAX_QUOTE_TOTAL_CENTS = 999_999_999_999;

/** `quotes.installation_cost_cents` es integer (int4): su máximo en centavos. */
export const MAX_INSTALLATION_CENTS = 2_147_483_647;

/** "1234.5" / "1234.50" → 123450. Texto inválido → NaN (nunca adivina). */
export function moneyToCents(decimal: string): number {
  if (!/^\d+(\.\d{1,2})?$/.test(decimal)) return Number.NaN;
  const [whole = '0', fraction = ''] = decimal.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

export const centsToMoney = (cents: number): string => (cents / 100).toFixed(2);

export const lineTotalCents = (quantity: number, unitCents: number) => quantity * unitCents;

// ── Instalación ───────────────────────────────────────────────────────────────────────────────

export interface InstallationPricing {
  /** Mínimo por proyecto (= por cotización / sección del carrito), en centavos. */
  flatPerProjectCents: number;
  /** Costo por unidad instalada, en centavos. */
  perUnitCents: number;
  /** max = el mayor de los dos; flat = solo el fijo; per_unit = solo por unidad. */
  rule: 'max' | 'flat' | 'per_unit';
}

/**
 * Placeholder del spec: "$150 por proyecto o $15 por ítem" → se cobra el MAYOR de los dos,
 * contando unidades. Luego se configurará por dealer/fabricante (resolveInstallationPricing).
 */
export const INSTALLATION_PRICING_DEFAULT = {
  flatPerProjectCents: 15_000,
  perUnitCents: 1_500,
  rule: 'max',
} as const satisfies InstallationPricing;

export function installationEstimateCents(
  units: number,
  pricing: InstallationPricing = INSTALLATION_PRICING_DEFAULT,
): number {
  if (units <= 0) return 0;
  const perUnit = pricing.perUnitCents * units;
  if (pricing.rule === 'flat') return pricing.flatPerProjectCents;
  if (pricing.rule === 'per_unit') return perUnit;
  return Math.max(pricing.flatPerProjectCents, perUnit);
}

export interface TotalsLine {
  quantity: number;
  unitCents: number;
}

export interface QuoteTotals {
  units: number;
  subtotalCents: number;
  installationCents: number;
  totalCents: number;
  /** El total no cabe en numeric(12,2), la instalación no cabe en int4, o no son enteros seguros. */
  tooLarge: boolean;
}

export function quoteTotals(input: {
  lines: readonly TotalsLine[];
  requiresInstallation: boolean;
  pricing?: InstallationPricing;
}): QuoteTotals {
  let units = 0;
  let subtotalCents = 0;
  for (const line of input.lines) {
    units += line.quantity;
    subtotalCents += lineTotalCents(line.quantity, line.unitCents);
  }
  const installationCents = input.requiresInstallation
    ? installationEstimateCents(units, input.pricing)
    : 0;
  const totalCents = subtotalCents + installationCents;
  return {
    units,
    subtotalCents,
    installationCents,
    totalCents,
    tooLarge:
      !Number.isSafeInteger(totalCents) ||
      totalCents > MAX_QUOTE_TOTAL_CENTS ||
      installationCents > MAX_INSTALLATION_CENTS,
  };
}

// ── Umbral enterprise ─────────────────────────────────────────────────────────────────────────

/**
 * Regla única (ficha de producto y carrito): enterprise desde el umbral, inclusive ("Desde {n}
 * unidades"). El umbral es el del PRODUCTO (al crearlo copia el default del fabricante).
 */
export const isEnterpriseQuantity = (quantity: number, threshold: number) => quantity >= threshold;

/** Productos enterprise de una cotización: cantidades SUMADAS por producto (todas sus líneas). */
export function enterpriseProductIds(
  lines: readonly { productId: string; quantity: number; enterpriseThreshold: number }[],
): Set<string> {
  const totals = new Map<string, { quantity: number; threshold: number }>();
  for (const l of lines) {
    const prev = totals.get(l.productId);
    totals.set(l.productId, {
      quantity: (prev?.quantity ?? 0) + l.quantity,
      threshold: l.enterpriseThreshold,
    });
  }
  return new Set(
    [...totals].filter(([, t]) => isEnterpriseQuantity(t.quantity, t.threshold)).map(([id]) => id),
  );
}

// ── Snapshot de la variante ───────────────────────────────────────────────────────────────────

/**
 * Etiqueta legible de una variante desde su `options_json`: valores simples, claves en orden de
 * código (= COLLATE "C"), "clave: valor" unidos por " · ". La migración 0018 usa la misma regla.
 */
export function variantLabel(optionsJson: unknown): string | null {
  if (typeof optionsJson !== 'object' || optionsJson === null || Array.isArray(optionsJson)) {
    return null;
  }
  const parts = Object.entries(optionsJson as Record<string, unknown>)
    .filter(
      (e): e is [string, string | number | boolean] =>
        typeof e[1] === 'string' || typeof e[1] === 'number' || typeof e[1] === 'boolean',
    )
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}: ${String(v)}`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

// ── Configuración guardada (Prompt 17) ────────────────────────────────────────────────────────

export const storedConfigurationSchema = z.looseObject({
  variantId: z.uuid().nullable().optional(),
  com: z
    .looseObject({
      fabricKey: z.string().nullable().optional(),
      upchargePending: z.boolean().optional(),
    })
    .nullable()
    .optional(),
});

export interface LineCom {
  /** El diseñador eligió COM (tela propia) para esta línea. */
  selected: boolean;
  /** Foto de la tela; null = COM elegido sin tela todavía. */
  fabricKey: string | null;
}

export function comOf(configurationJson: unknown): LineCom {
  const parsed = storedConfigurationSchema.safeParse(configurationJson);
  const com = parsed.success ? parsed.data.com : null;
  if (!com) return { selected: false, fabricKey: null };
  return { selected: true, fabricKey: com.fabricKey ?? null };
}

const UUID_RE = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/** La tela COM debe ser una foto del propio diseñador (`<designer>/com-<uuid>.jpg`). */
export const isOwnFabricKey = (designerId: string, key: string) =>
  new RegExp(`^${designerId}/com-${UUID_RE}\\.jpg$`).test(key);

// ── Pre-submission Checker ────────────────────────────────────────────────────────────────────

export const CART_LINE_ISSUES = [
  'PRODUCT_UNAVAILABLE',
  'VARIANT_REQUIRED',
  'VARIANT_UNAVAILABLE',
  'COM_FABRIC_MISSING',
  'COM_NOT_ACCEPTED',
  'CURRENCY_MISMATCH',
] as const;
export type CartLineIssue = (typeof CART_LINE_ISSUES)[number];

export const CART_QUOTE_ISSUES = ['EMPTY', 'LINK_REQUIRED', 'TOTAL_TOO_LARGE'] as const;
export type CartQuoteIssue = (typeof CART_QUOTE_ISSUES)[number];

export interface CartLineFacts {
  /** Producto publicado y no borrado. */
  productActive: boolean;
  /** El producto tiene al menos una variante disponible (→ exige elegir una). */
  productHasAvailableVariants: boolean;
  variantId: string | null;
  /** null = la línea no tiene variante. */
  variantAvailable: boolean | null;
  com: LineCom;
  comAccepted: boolean;
  /** La tela es una foto válida del diseñador (forma de la clave; el archivo se mira aparte). */
  fabricKeyValid: boolean;
  lineCurrency: string;
  quoteCurrency: string;
}

/** Problemas de una línea. TODOS bloquean el envío. */
export function cartLineIssues(f: CartLineFacts): CartLineIssue[] {
  const issues: CartLineIssue[] = [];
  if (!f.productActive) issues.push('PRODUCT_UNAVAILABLE');
  if (f.variantId === null && f.productHasAvailableVariants) issues.push('VARIANT_REQUIRED');
  if (f.variantId !== null && f.variantAvailable !== true) issues.push('VARIANT_UNAVAILABLE');
  if (f.com.selected && (f.com.fabricKey === null || !f.fabricKeyValid)) {
    issues.push('COM_FABRIC_MISSING');
  }
  if (f.com.selected && !f.comAccepted) issues.push('COM_NOT_ACCEPTED');
  if (f.lineCurrency !== f.quoteCurrency) issues.push('CURRENCY_MISMATCH');
  return issues;
}

export function cartQuoteIssues(f: {
  lineCount: number;
  linked: boolean;
  tooLarge: boolean;
}): CartQuoteIssue[] {
  const issues: CartQuoteIssue[] = [];
  if (f.lineCount === 0) issues.push('EMPTY');
  if (!f.linked) issues.push('LINK_REQUIRED');
  if (f.tooLarge) issues.push('TOTAL_TOO_LARGE');
  return issues;
}

export const canSubmitQuote = (
  lineIssues: readonly (readonly CartLineIssue[])[],
  quoteIssues: readonly CartQuoteIssue[],
) => quoteIssues.length === 0 && lineIssues.every((l) => l.length === 0);

// ── Compra directa (B2C) ──────────────────────────────────────────────────────────────────────

export const DIRECT_PURCHASE_BLOCKS = [
  /** Regla del spec: TODOS los productos con `direct_purchase_enabled`. */
  'NOT_ALL_DIRECT',
  /** Cantidad enterprise → se negocia con una cotización. */
  'ENTERPRISE_QUANTITY',
  /** COM sin recargo informado: el precio está incompleto, no se cobra. */
  'COM_UPCHARGE_PENDING',
  /** El Pre-submission Checker tiene problemas. */
  'BLOCKING_ISSUES',
  /** No hay pasarela (ni simulada) configurada. */
  'PAYMENTS_UNAVAILABLE',
] as const;
export type DirectPurchaseBlock = (typeof DIRECT_PURCHASE_BLOCKS)[number];

export function directPurchaseEligibility(input: {
  lines: readonly { directPurchaseEnabled: boolean; comUpchargePending: boolean }[];
  enterprise: boolean;
  blocking: boolean;
  paymentsAvailable: boolean;
}): { eligible: boolean; reasons: DirectPurchaseBlock[] } {
  const reasons: DirectPurchaseBlock[] = [];
  if (input.lines.length === 0 || !input.lines.every((l) => l.directPurchaseEnabled)) {
    reasons.push('NOT_ALL_DIRECT');
  }
  if (input.enterprise) reasons.push('ENTERPRISE_QUANTITY');
  if (input.lines.some((l) => l.comUpchargePending)) reasons.push('COM_UPCHARGE_PENDING');
  if (input.blocking) reasons.push('BLOCKING_ISSUES');
  if (!input.paymentsAvailable) reasons.push('PAYMENTS_UNAVAILABLE');
  return { eligible: reasons.length === 0, reasons };
}

// ── Entradas (estrictas: el cliente nunca manda precios ni datos de tarjeta) ──────────────────

export const MAX_CART_LINES = 200;

export const cartLineIdInputSchema = z.strictObject({ lineId: z.uuid() });

export const updateCartQuantityInputSchema = z.strictObject({
  lineId: z.uuid(),
  quantity: z.int().min(1).max(MAX_QUOTE_QUANTITY),
});

export const setInstallationInputSchema = z.strictObject({
  quoteId: z.uuid(),
  requiresInstallation: z.boolean(),
});

export const attachComFabricInputSchema = z.strictObject({
  lineId: z.uuid(),
  fabricId: z.uuid(),
});

export const quoteIdInputSchema = z.strictObject({ quoteId: z.uuid() });

export const moneyStringSchema = z.string().regex(/^\d{1,10}\.\d{2}$/);

export const checkoutContactSchema = z.strictObject({
  name: z.string().trim().min(2).max(120),
  email: emailSchema,
  company: z.string().trim().min(1).max(160),
  /** Estado / provincia / región (texto libre: hay usuarios en es, en y fr). */
  state: z.string().trim().min(2).max(80),
});
export type CheckoutContact = z.infer<typeof checkoutContactSchema>;

export const submitQuoteInputSchema = z.strictObject({
  quoteId: z.uuid(),
  contact: checkoutContactSchema,
  /** Total que vio el diseñador: si el precio vivo cambió, el servidor rechaza (TOTAL_CHANGED). */
  expectedTotal: moneyStringSchema,
  /** Dealer elegido (solo entre sus vínculos aprobados); sin él, el más antiguo. */
  dealerId: z.uuid().optional(),
});
export type SubmitQuoteInput = z.infer<typeof submitQuoteInputSchema>;

/** Pago SIMULADO: no existe ningún campo donde quepa un número de tarjeta. */
export const SIMULATED_PAYMENT_TOKENS = ['sim_approved', 'sim_declined'] as const;
export type SimulatedPaymentToken = (typeof SIMULATED_PAYMENT_TOKENS)[number];

export const directPurchaseInputSchema = submitQuoteInputSchema.extend({
  payment: z.strictObject({
    method: z.literal('simulated'),
    token: z.enum(SIMULATED_PAYMENT_TOKENS),
  }),
});
export type DirectPurchaseInput = z.infer<typeof directPurchaseInputSchema>;
