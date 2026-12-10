import {
  CERTIFICATION_CODES,
  CURRENCY_CODES,
  emptyProposal,
  skuSchema,
  type CertificationCode,
  type DetectedCertification,
  type DiffField,
  type ImportProposal,
  type ImportWarning,
  type RawProduct,
} from '@gocattalog/domain';

import { clip } from '../text';
import { mapCategory } from './categories';
import { detectCertifications } from './certifications';
import { parseDimensions } from './dimensions';
import {
  parseCountry,
  parseLeadTimeWeeks,
  parseMaterials,
  parseWarrantyYears,
  parseWeightCapacityLbs,
} from './misc';
import { parsePrice } from './price';

export interface ProposalContext {
  /** Moneda del tenant (si el precio no trae símbolo). */
  currency: ImportProposal['commercial']['currency'];
  /** Categorías habilitadas del tenant. */
  allowedCategories: ReadonlySet<string>;
}

export interface Proposed {
  data: ImportProposal;
  detected: DetectedCertification[];
  warnings: ImportWarning[];
  /**
   * Campos que el archivo SÍ traía (Prompt 09). Un campo ausente no es un cambio: sin columna
   * de plazo, o sin símbolo de moneda, no se pisa el dato vigente.
   */
  present: DiffField[];
}

const text = (v: string | null | undefined, max: number) => {
  const t = v?.trim();
  return t ? clip(t, max) : null;
};

type Currency = (typeof CURRENCY_CODES)[number];
const isCurrency = (v: string | null): v is Currency =>
  v !== null && (CURRENCY_CODES as readonly string[]).includes(v);

const HTTPS_IMAGE = /^https:\/\/[^\s"'<>]+$/;

/**
 * Un producto en bruto (textos de Excel/CSV/PDF/LLM) → propuesta del formulario de producto.
 * Es el ÚNICO embudo: todas las fuentes se normalizan con las mismas reglas. Lo que no se
 * pudo leer queda null (= "pendiente / solicitar al fabricante"), nunca un valor inventado.
 */
export function rawToProposal(
  raw: RawProduct,
  ctx: ProposalContext,
  extra: { imageUrl?: string | null } = {},
): Proposed {
  const warnings = new Set<ImportWarning>();
  const present = new Set<DiffField>();
  const p = emptyProposal({ currency: ctx.currency });

  // Identificación.
  const sku = text(raw.sku, 64);
  const parsedSku = sku ? skuSchema.safeParse(sku) : null;
  p.identification.sku = parsedSku?.success ? parsedSku.data : null;
  if (!p.identification.sku) warnings.add('sku_missing');
  p.identification.name = text(raw.name, 160);
  p.identification.type = text(raw.type, 64);
  p.identification.collectionCode = text(raw.collection, 64);

  let category = mapCategory(raw.category);
  if (!category) {
    category = mapCategory(raw.type) ?? mapCategory(raw.name);
    if (category) warnings.add('category_inferred');
    else warnings.add('category_unmapped');
  }
  if (category && !ctx.allowedCategories.has(category)) warnings.add('category_not_allowed');
  p.identification.officeCategory = category;
  if (p.identification.name) present.add('name');
  if (category) present.add('office_category');

  // Comercial.
  const price = parsePrice(raw.price);
  if (price) {
    p.commercial.basePrice = price.amount;
    for (const w of price.warnings) warnings.add(w);
    const declared = text(raw.currency, 10)?.toUpperCase() ?? null;
    const currency = price.currency ?? (isCurrency(declared) ? declared : null);
    present.add('base_price');
    if (currency) present.add('currency');
    if (currency && currency !== ctx.currency) {
      p.commercial.currency = currency;
      warnings.add('currency_mismatch');
    }
  } else warnings.add('price_missing');
  p.commercial.leadTimeWeeks = parseLeadTimeWeeks(raw.leadTime);
  if (p.commercial.leadTimeWeeks !== null) present.add('lead_time_weeks');

  // Técnico.
  const dims = parseDimensions(raw.dimensions);
  if (dims) {
    p.technical.dimensions = dims.dimensions;
    if (dims.heightRange && dims.heightRange.maxIn <= 200)
      p.technical.heightRange = dims.heightRange;
    for (const w of dims.warnings) warnings.add(w);
  }
  p.technical.materials = parseMaterials(raw.materials);
  p.technical.weightCapacityLbs = parseWeightCapacityLbs(raw.weightCapacity);

  // Especificaciones.
  p.specifications.warrantyYears = parseWarrantyYears(raw.warranty);
  p.specifications.countryOfOrigin = parseCountry(raw.countryOfOrigin);

  // Cumplimiento: todo lo detectado entra como "pending" (certified exige documento).
  const certs = detectCertifications(raw.certifications, { context: 'field', category });
  for (const w of certs.warnings) warnings.add(w);
  const codes = [
    ...new Set(
      certs.detected
        .map((d) => d.code)
        .filter((c): c is CertificationCode => c !== null && CERTIFICATION_CODES.includes(c)),
    ),
  ];
  p.compliance.certifications = codes.map((standard) => ({
    standard,
    status: 'pending',
    documentUrl: null,
  }));
  if (codes.includes('BAA') || codes.includes('TAA')) p.commercial.baaTaaCompliant = true;
  // La lista cuenta como completa (y permite detectar certificaciones que desaparecen) solo si
  // el archivo traía certificaciones y TODAS se reconocieron. Celda vacía = dato ausente.
  const hadText = raw.certifications.some((c) => c.trim() !== '');
  if (hadText && certs.detected.length > 0 && certs.detected.every((d) => d.code !== null)) {
    present.add('certifications');
  }

  // Visual: una URL https de imagen (Excel) se usa; de un PDF no se recorta nada → pendiente.
  const image = text(extra.imageUrl, 2048);
  if (image && HTTPS_IMAGE.test(image)) p.visual.mainImageUrl = image;
  else warnings.add('image_pending');

  return { data: p, detected: certs.detected, warnings: [...warnings], present: [...present] };
}
