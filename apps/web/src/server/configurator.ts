import { eq, schema, type AppDatabase } from '@gocattalog/db';
import {
  buildSelectors,
  COM_FABRIC_MAX_EDGE,
  CONFIG_GROUP_OF,
  configuredLeadTime,
  configuredQuickship,
  configuredUnitPrice,
  findVariant,
  fromPrice,
  normalizeOptionValue,
  normalizeVariantOptions,
  selectionOf,
  type ConfigAttrs,
  type ConfigGroup,
  type ConfigSelector,
  type ConfigurationInput,
  type OfficeCategoryCode,
} from '@gocattalog/domain';
import sharp from 'sharp';

/**
 * Configurador de producto (Prompt 17), lado servidor. El precio, el plazo y el quick-ship de
 * cada configuración se calculan aquí con las fórmulas de @gocattalog/domain: la UI solo elige
 * entre valores ya calculados (cambio instantáneo, sin recargar) y el servidor vuelve a
 * resolver y validar la configuración antes de guardarla en la cotización.
 */

export const CONFIG_ERRORS = {
  /** El producto tiene variantes y no se eligió ninguna configuración. */
  CONFIGURATION_REQUIRED: 'CONFIGURATION_REQUIRED',
  /** La selección no corresponde a ninguna variante disponible. */
  COMBINATION_UNAVAILABLE: 'COMBINATION_UNAVAILABLE',
  COM_NOT_ACCEPTED: 'COM_NOT_ACCEPTED',
  COM_FABRIC_NOT_FOUND: 'COM_FABRIC_NOT_FOUND',
  INVALID_FABRIC_IMAGE: 'INVALID_FABRIC_IMAGE',
} as const;

export class ConfigurationError extends Error {
  constructor(readonly code: (typeof CONFIG_ERRORS)[keyof typeof CONFIG_ERRORS]) {
    super(code);
    this.name = 'ConfigurationError';
  }
}

type ProductRow = typeof schema.products.$inferSelect;

export interface LoadedVariant {
  id: string;
  attrs: ConfigAttrs;
  available: boolean;
  priceDelta: string;
  imageUrl: string | null;
  quickship: boolean | null;
  optionsJson: unknown;
}

export const groupOf = (category: string): ConfigGroup =>
  (CONFIG_GROUP_OF as Record<string, ConfigGroup | undefined>)[category as OfficeCategoryCode] ??
  'other';

/** Variantes DISPONIBLES del producto con sus atributos normalizados, más specs y COM. */
export async function loadConfigSource(db: AppDatabase, product: ProductRow) {
  const group = groupOf(product.officeCategory);
  const [rows, [specs], [com]] = await Promise.all([
    db
      .select()
      .from(schema.productVariants)
      .where(eq(schema.productVariants.productId, product.id)),
    db
      .select({
        quickship: schema.productSpecs.quickship,
        quickshipDays: schema.productSpecs.quickshipLeadTimeDays,
      })
      .from(schema.productSpecs)
      .where(eq(schema.productSpecs.productId, product.id))
      .limit(1),
    db.select().from(schema.productCom).where(eq(schema.productCom.productId, product.id)).limit(1),
  ]);
  const variants: LoadedVariant[] = rows
    .filter((v) => v.available)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
    .map((v) => ({
      id: v.id,
      attrs: normalizeVariantOptions(group, v.optionsJson),
      available: true,
      priceDelta: v.priceDelta,
      imageUrl: v.imageUrl,
      quickship: v.quickship,
      optionsJson: v.optionsJson,
    }));
  const selectors = buildSelectors(group, variants);
  return {
    group,
    variants,
    selectors,
    productQuickship: specs?.quickship ?? null,
    quickshipDays: specs?.quickshipDays ?? null,
    com: com ?? null,
  };
}
export type ConfigSource = Awaited<ReturnType<typeof loadConfigSource>>;

/**
 * Vista del configurador para la UI. `exact` = vínculo aprobado (precio trade); si no, cada
 * total se muestra en banda hacia abajo (misma regla que el precio "desde").
 */
export function configuratorView(
  product: ProductRow,
  src: ConfigSource,
  opts: { exact: boolean; preferVariantId?: string },
) {
  const show = (unit: string) => (opts.exact ? unit : fromPrice(unit));
  const comAccepted = src.com?.accepts === true;
  const priceOf = (delta: string | null, com: boolean) =>
    show(
      configuredUnitPrice({
        basePrice: product.basePrice,
        priceDelta: delta,
        com,
        comUpcharge: src.com?.upcharge ?? null,
      }).unit,
    );
  const base = priceOf(null, false);
  const variants = src.variants.map((v) => {
    const price = priceOf(v.priceDelta, false);
    return {
      id: v.id,
      attrs: v.attrs,
      available: true,
      imageUrl: v.imageUrl,
      price,
      priceWithCom: comAccepted ? priceOf(v.priceDelta, true) : null,
      // Sin vínculo: diferencia entre totales en banda (no revela el delta exacto).
      priceDelta: opts.exact ? v.priceDelta : (Number(price) - Number(base)).toFixed(2),
      quickship: configuredQuickship({
        productQuickship: src.productQuickship,
        variantQuickship: v.quickship,
        com: false,
      }),
    };
  });
  const preferred = src.variants.find((v) => v.id === opts.preferVariantId) ?? src.variants[0];
  return {
    productId: product.id,
    group: src.group,
    currency: product.currency,
    visibility: opts.exact ? ('exact' as const) : ('from' as const),
    selectors: src.selectors,
    variants,
    defaultSelection: preferred ? selectionOf(src.selectors, preferred) : {},
    /** Producto sin variantes: un solo precio. */
    basePrice: base,
    basePriceWithCom: comAccepted ? priceOf(null, true) : null,
    baseQuickship: configuredQuickship({
      productQuickship: src.productQuickship,
      variantQuickship: null,
      com: false,
    }),
    leadTime: { minWeeks: product.leadTimeWeeks, maxWeeks: product.leadTimeMaxWeeks },
    quickshipDays: src.quickshipDays,
    com: comAccepted
      ? {
          accepts: true as const,
          extraLeadTimeDays: src.com?.extraLeadTimeDays ?? null,
          minYards: src.com?.minYards ?? null,
          upcharge: opts.exact ? (src.com?.upcharge ?? null) : null,
          upchargePending: (src.com?.upcharge ?? null) === null,
        }
      : null,
  };
}

/** Selección de la UI → atributos normalizados (mismas reglas que las variantes). */
export function normalizeSelection(selection: Record<string, string>): ConfigAttrs {
  return Object.fromEntries(
    Object.entries(selection).map(([k, v]) => [k, normalizeOptionValue(v) ?? '']),
  );
}

export const comFabricKey = (designerId: string, fabricId: string) =>
  `${designerId}/com-${fabricId}.jpg`;

/**
 * Resuelve y VALIDA una configuración contra la base (antes de guardarla en la cotización):
 * la combinación debe ser una variante disponible del producto; COM exige que el producto lo
 * acepte y que la foto de tela sea del diseñador. Devuelve precio exacto y la configuración a
 * guardar en `quote_items.configuration_json`.
 */
export async function resolveConfiguration(input: {
  product: ProductRow;
  src: ConfigSource;
  configuration: ConfigurationInput | undefined;
  designerId: string;
  fabricExists: (key: string) => Promise<boolean>;
}) {
  const { product, src, configuration } = input;
  let variant: LoadedVariant | null = null;
  let selection: ConfigAttrs = {};
  if (src.variants.length > 0) {
    if (!configuration) throw new ConfigurationError(CONFIG_ERRORS.CONFIGURATION_REQUIRED);
    variant = findVariant(src.selectors, src.variants, normalizeSelection(configuration.selection));
    if (!variant) throw new ConfigurationError(CONFIG_ERRORS.COMBINATION_UNAVAILABLE);
    selection = selectionOf(src.selectors, variant);
  }

  let fabricKey: string | null = null;
  if (configuration?.com) {
    if (src.com?.accepts !== true) throw new ConfigurationError(CONFIG_ERRORS.COM_NOT_ACCEPTED);
    fabricKey = comFabricKey(input.designerId, configuration.com.fabricId);
    if (!(await input.fabricExists(fabricKey))) {
      throw new ConfigurationError(CONFIG_ERRORS.COM_FABRIC_NOT_FOUND);
    }
  }
  const com = fabricKey !== null;
  const price = configuredUnitPrice({
    basePrice: product.basePrice,
    priceDelta: variant?.priceDelta ?? null,
    com,
    comUpcharge: src.com?.upcharge ?? null,
  });
  const leadTime = configuredLeadTime({
    minWeeks: product.leadTimeWeeks,
    maxWeeks: product.leadTimeMaxWeeks,
    com,
    comExtraLeadTimeDays: src.com?.extraLeadTimeDays ?? null,
  });
  const quickship = configuredQuickship({
    productQuickship: src.productQuickship,
    variantQuickship: variant?.quickship ?? null,
    com,
  });
  return {
    variantId: variant?.id ?? null,
    unitPrice: price.unit,
    fabricKey,
    configurationJson: {
      version: 1,
      sku: product.sku,
      variantId: variant?.id ?? null,
      selection,
      options: variant?.optionsJson ?? null,
      com: com
        ? {
            fabricKey,
            upcharge: price.comUpcharge,
            upchargePending: price.comUpchargePending,
            extraLeadTimeDays: src.com?.extraLeadTimeDays ?? null,
          }
        : null,
      price,
      leadTime,
      quickship,
    },
  };
}

/** Foto de tela COM → JPEG reducido (lado mayor ≤ 768 px). Rechaza lo que no es imagen. */
export async function normalizeFabricImage(base64: string): Promise<Uint8Array> {
  try {
    const bytes = Buffer.from(base64, 'base64');
    const out = await sharp(bytes, { limitInputPixels: 40_000_000 })
      .rotate()
      .resize(COM_FABRIC_MAX_EDGE, COM_FABRIC_MAX_EDGE, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 85 })
      .toBuffer();
    return new Uint8Array(out);
  } catch {
    throw new ConfigurationError(CONFIG_ERRORS.INVALID_FABRIC_IMAGE);
  }
}

export type { ConfigSelector };
