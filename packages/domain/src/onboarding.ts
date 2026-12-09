import { z } from 'zod';

import { emailSchema } from './auth';
import { brandingFieldSchemas } from './branding';
import { LOCALES } from './vocabulary';

/**
 * Wizard de onboarding del fabricante. Los MISMOS esquemas validan el formulario en el
 * cliente y la mutación en el servidor (apps/web/src/server/routers/onboarding.ts).
 */
export const ONBOARDING_STEPS = [
  'identity',
  'contact',
  'locale',
  'categories',
  'pricing',
  'firstProduct',
] as const;
export type OnboardingStepKey = (typeof ONBOARDING_STEPS)[number];
export const ONBOARDING_STEP_COUNT = ONBOARDING_STEPS.length;

/** Número de paso 1..6 (lo que se guarda en tenants.onboarding_step). */
export const onboardingStepNumberSchema = z.int().min(1).max(ONBOARDING_STEP_COUNT);
export type OnboardingStepNumber = 1 | 2 | 3 | 4 | 5 | 6;

export const stepKeyOf = (step: number): OnboardingStepKey =>
  ONBOARDING_STEPS[Math.min(Math.max(step, 1), ONBOARDING_STEP_COUNT) - 1] ?? 'identity';

/** Monedas que ofrece el wizard (ISO 4217; la base acepta cualquier código de 3 letras). */
export const CURRENCY_CODES = ['USD', 'CAD', 'MXN', 'EUR', 'GBP'] as const;
export type CurrencyCode = (typeof CURRENCY_CODES)[number];

/** Umbral enterprise por defecto: a partir de N unidades la cotización es "enterprise". */
export const DEFAULT_ENTERPRISE_THRESHOLD = 10;

/**
 * Tipografías ofrecidas. `default` = la del design system (no se guarda fontFamily). El valor
 * es una pila CSS con respaldo genérico: no se carga ninguna fuente externa.
 */
export const FONT_PRESETS = {
  default: null,
  system: 'system-ui, sans-serif',
  humanist: '"Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  geometric: 'Montserrat, Futura, "Century Gothic", sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  mono: '"SF Mono", Menlo, Consolas, monospace',
} as const satisfies Record<string, string | null>;
export type FontPreset = keyof typeof FONT_PRESETS;

export const fontPresetOf = (fontFamily: string | null | undefined): FontPreset => {
  const match = (Object.keys(FONT_PRESETS) as FontPreset[]).find(
    (key) => FONT_PRESETS[key] === (fontFamily ?? null),
  );
  return match ?? 'default';
};

/** Colores por defecto del formulario (los mismos tonos neutros del design system). */
export const DEFAULT_BRAND_COLORS = {
  primaryColor: '#1f2937',
  secondaryColor: '#e5e7eb',
  accentColor: '#2563eb',
} as const;

/* ── Esquemas por paso ─────────────────────────────────────────────────────── */

export const identityStepSchema = z.object({
  /** https://… o /api/assets/… (subida de archivo). Null = sin logo. */
  logoUrl: brandingFieldSchemas.logoUrl.nullable(),
  primaryColor: brandingFieldSchemas.primaryColor,
  secondaryColor: brandingFieldSchemas.secondaryColor,
  accentColor: brandingFieldSchemas.accentColor,
  /** Null = tipografía por defecto. */
  fontFamily: brandingFieldSchemas.fontFamily.nullable(),
});
export type IdentityStep = z.infer<typeof identityStepSchema>;

const websiteSchema = z
  .string()
  .trim()
  .max(2048)
  .transform((v) => (/^https?:\/\//i.test(v) ? v : `https://${v}`))
  .pipe(z.url({ protocol: /^https?$/, hostname: z.regexes.domain }));

export const contactStepSchema = z.object({
  tradeName: z.string().trim().min(2).max(120),
  legalName: z.string().trim().min(2).max(160),
  quoteEmail: emailSchema,
  /** Formato internacional laxo: dígitos, espacios, +, (), -, . (7 a 25 caracteres). */
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9][0-9 ().-]{5,23}[0-9]$/),
  website: websiteSchema,
});
export type ContactStep = z.infer<typeof contactStepSchema>;

export const localeStepSchema = z.object({ locale: z.enum(LOCALES) });
export type LocaleStep = z.infer<typeof localeStepSchema>;

/** Códigos de office_categories (la existencia de cada código la valida el servidor). */
export const categoriesStepSchema = z.object({
  categories: z
    .array(
      z
        .string()
        .trim()
        .regex(/^[a-z0-9_]{1,64}$/),
    )
    .min(1)
    .max(50)
    .transform((codes) => [...new Set(codes)]),
});
export type CategoriesStep = z.infer<typeof categoriesStepSchema>;

export const pricingStepSchema = z.object({
  enterpriseThreshold: z.coerce.number().int().min(1).max(100_000),
  currency: z.enum(CURRENCY_CODES),
});
export type PricingStep = z.infer<typeof pricingStepSchema>;

export const firstProductSchema = z.object({
  sku: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/),
  name: z.string().trim().min(2).max(160),
  officeCategory: z
    .string()
    .trim()
    .regex(/^[a-z0-9_]{1,64}$/),
  basePrice: z.coerce.number().min(0).max(10_000_000),
});
export type FirstProduct = z.infer<typeof firstProductSchema>;

/** Paso 6: crear el primer producto o saltarlo (se puede cargar luego en el catálogo). */
export const firstProductStepSchema = z.discriminatedUnion('skip', [
  z.object({ skip: z.literal(true) }),
  z.object({ skip: z.literal(false), product: firstProductSchema }),
]);
export type FirstProductStep = z.infer<typeof firstProductStepSchema>;

/** Esquema por paso (pasos 1–5; el 6 lo cierra `onboarding.complete`). */
export const ONBOARDING_STEP_SCHEMAS = {
  1: identityStepSchema,
  2: contactStepSchema,
  3: localeStepSchema,
  4: categoriesStepSchema,
  5: pricingStepSchema,
} as const;
export type SavableStep = keyof typeof ONBOARDING_STEP_SCHEMAS;

/**
 * Entrada de `onboarding.saveStep`. `advance = false` es "Guardar y salir": guarda sin avanzar
 * y al volver el wizard retoma en ESE paso.
 */
export const saveStepInputSchema = z.discriminatedUnion('step', [
  z.object({ step: z.literal(1), advance: z.boolean(), data: identityStepSchema }),
  z.object({ step: z.literal(2), advance: z.boolean(), data: contactStepSchema }),
  z.object({ step: z.literal(3), advance: z.boolean(), data: localeStepSchema }),
  z.object({ step: z.literal(4), advance: z.boolean(), data: categoriesStepSchema }),
  z.object({ step: z.literal(5), advance: z.boolean(), data: pricingStepSchema }),
]);
export type SaveStepInput = z.infer<typeof saveStepInputSchema>;

export const helpRequestInputSchema = z.object({
  step: onboardingStepNumberSchema,
  message: z.string().trim().max(1000).optional(),
});

/* ── Navegación ────────────────────────────────────────────────────────────── */

/**
 * Paso guardado tras un "Siguiente" o "Guardar y salir". Volver a un paso anterior no hace
 * perder lo alcanzado: el paso guardado nunca retrocede por guardar un paso previo.
 */
export function nextStoredStep(stored: number, saved: number, advance: boolean): number {
  const target = advance ? saved + 1 : saved;
  return Math.min(Math.max(stored, target), ONBOARDING_STEP_COUNT);
}

/** Dónde retomar al volver: null si ya terminó; si no, el paso guardado (acotado a 1..6). */
export function resumeStep(state: {
  step: number;
  completedAt: Date | string | null;
}): OnboardingStepNumber | null {
  if (state.completedAt) return null;
  const step = Math.min(Math.max(Math.trunc(state.step) || 1, 1), ONBOARDING_STEP_COUNT);
  return step as OnboardingStepNumber;
}

/** Errores de validación por campo (primer mensaje de cada ruta), para el formulario. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.map(String).join('.') || '_';
    out[key] ??= issue.code;
  }
  return out;
}
