import type { InferInsertModel } from 'drizzle-orm';

import type {
  AssetTypeCode,
  addonRequests,
  catalogChanges,
  catalogVersions,
  designerLinks,
  designers,
  productAssets,
  productCertifications,
  productCom,
  products,
  tenantCategories,
  productSpecs,
  productVariants,
  quoteItems,
  quotes,
  sessionsUsage,
  tenantServicePricing,
  tenants,
  users,
} from '../schema';

/**
 * Datos de demostración REPRODUCIBLES: todos los ids son fijos, así correr el seed dos
 * veces actualiza las mismas filas en vez de duplicarlas. Nada de esto es un cliente real.
 */

/** uuid v4 determinista: prefijo de 2 hex por entidad + número de fila. */
const uid = (prefix: string, n: number) =>
  `${prefix}000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

export const SEED_IDS = {
  manufacturer: uid('a0', 1),
  dealer: uid('a0', 2),
  adminUser: uid('b0', 1),
  manufacturerUser: uid('b0', 2),
  dealerUser: uid('b0', 3),
  designerUser: uid('b0', 4),
  designer: uid('c0', 1),
  designerLink: uid('c1', 1),
  catalogVersion: uid('d0', 1),
  catalogChange: uid('d1', 1),
  quote: uid('e0', 1),
  product: (n: number) => uid('10', n),
  variant: (product: number, v: number) => uid('11', product * 10 + v),
} as const;

const T = SEED_IDS.manufacturer;
const assetUrl = (sku: string, file: string) =>
  `https://assets.example.com/demo/${sku.toLowerCase()}/${file}`;

export const seedTenants: InferInsertModel<typeof tenants>[] = [
  {
    id: SEED_IDS.manufacturer,
    name: 'Northbeam Contract (demo)',
    legalName: 'Northbeam Contract Furniture LLC (demo)',
    brandingJson: { primaryColor: '#1F3A5F', logoUrl: null },
    contactEmail: 'catalog@northbeam.example.com',
    quoteEmail: 'quotes@northbeam.example.com',
    phone: '+1 555 010 2030',
    website: 'https://northbeam.example.com',
    currency: 'USD',
    enterpriseThreshold: 10,
    // El fabricante demo ya terminó su onboarding (Prompt 06).
    onboardingStep: 6,
    onboardingCompletedAt: new Date('2026-01-06T15:00:00Z'),
    localeDefault: 'en-US',
    approvalPolicy: 'auto_verified_domain',
    subscriptionStatus: 'active',
    subscriptionPlan: 'manufacturer_annual',
  },
  {
    id: SEED_IDS.dealer,
    name: 'Atlas Office Dealers (demo)',
    brandingJson: {},
    contactEmail: 'hello@atlasdealers.example.com',
    localeDefault: 'es-MX',
    approvalPolicy: 'manual',
    subscriptionStatus: 'none',
    subscriptionPlan: null,
  },
];

export const seedUsers: InferInsertModel<typeof users>[] = [
  {
    id: SEED_IDS.adminUser,
    tenantId: null,
    role: 'admin',
    email: 'admin@gocattalog.example.com',
    emailDomain: 'gocattalog.example.com',
    verifiedAt: new Date('2026-01-05T15:00:00Z'),
  },
  {
    id: SEED_IDS.manufacturerUser,
    tenantId: SEED_IDS.manufacturer,
    role: 'manufacturer',
    email: 'ops@northbeam.example.com',
    emailDomain: 'northbeam.example.com',
    verifiedAt: new Date('2026-01-06T15:00:00Z'),
  },
  {
    id: SEED_IDS.dealerUser,
    tenantId: SEED_IDS.dealer,
    role: 'dealer',
    email: 'sales@atlasdealers.example.com',
    emailDomain: 'atlasdealers.example.com',
    verifiedAt: null,
  },
  {
    id: SEED_IDS.designerUser,
    tenantId: null,
    role: 'designer',
    email: 'maria@studio-lumen.example.com',
    emailDomain: 'studio-lumen.example.com',
    verifiedAt: new Date('2026-01-10T15:00:00Z'),
  },
];

export const seedDesigners: InferInsertModel<typeof designers>[] = [
  {
    id: SEED_IDS.designer,
    userId: SEED_IDS.designerUser,
    company: 'Studio Lumen (demo)',
    website: 'https://studio-lumen.example.com',
    credentialsJson: { ncidq: 'pending' },
    status: 'verified',
    premiumStatus: 'free',
    extraSessionsBalance: 0,
  },
];

export const seedDesignerLinks: InferInsertModel<typeof designerLinks>[] = [
  {
    id: SEED_IDS.designerLink,
    designerId: SEED_IDS.designer,
    tenantId: T,
    status: 'approved',
    approvedBy: SEED_IDS.manufacturerUser,
    approvedAt: new Date('2026-01-11T15:00:00Z'),
    attempts: 1,
    lastAttemptAt: new Date('2026-01-10T16:00:00Z'),
  },
];

export const seedSessionsUsage: InferInsertModel<typeof sessionsUsage>[] = [
  {
    id: uid('c2', 1),
    designerId: SEED_IDS.designer,
    month: '2026-12-01',
    sessionsUsed: 3,
    regenerationsUsed: 1,
  },
];

export const seedCatalogVersions: InferInsertModel<typeof catalogVersions>[] = [
  {
    id: SEED_IDS.catalogVersion,
    tenantId: T,
    sourceFileUrl: 'https://files.example.com/demo/northbeam-price-list-2026.xlsx',
    status: 'ready',
    stage: 'done',
    progress: 100,
    fileKind: 'xlsx',
    fileName: 'northbeam-price-list-2026.xlsx',
    finishedAt: new Date('2026-01-15T12:00:00Z'),
  },
];

interface ProductSeed {
  n: number;
  product: Omit<InferInsertModel<typeof products>, 'id' | 'tenantId'>;
  variants: InferInsertModel<typeof productVariants>['optionsJson'][];
  specs: Omit<InferInsertModel<typeof productSpecs>, 'id' | 'tenantId' | 'productId'>;
  certifications: { standard: string; status: 'certified' | 'pending' | 'not_applicable' }[];
  assets: { type: AssetTypeCode; available: boolean }[];
  com?: Omit<InferInsertModel<typeof productCom>, 'id' | 'tenantId' | 'productId'>;
}

const completeSpecs = (extra: Partial<ProductSeed['specs']>): ProductSeed['specs'] => ({
  status: 'complete',
  warrantyYears: 12,
  countryOfOrigin: 'US',
  moq: 1,
  installationRequired: false,
  cableManagement: false,
  quickship: false,
  baaTaaCompliant: true,
  careNotes: 'Limpiar con paño húmedo y jabón neutro.',
  terms: 'Net 30. FOB fábrica. Precios válidos 90 días.',
  ...extra,
});

/** Los 8 productos de oficina del seed (spec del Prompt 02). */
const PRODUCTS: ProductSeed[] = [
  {
    n: 1, // Silla operativa
    product: {
      sku: 'NB-TS-100',
      name: 'Aria Task Chair',
      officeCategory: 'task_seating',
      type: 'chair',
      style: 'ergonomic',
      collectionCode: 'ARIA',
      basePrice: '685.00',
      availability: 'in_stock',
      leadTimeWeeks: 2,
      leadTimeMaxWeeks: 3,
      status: 'active',
      directPurchaseEnabled: true,
      designerName: 'Studio Hale',
      description:
        'Silla operativa ergonómica con respaldo de malla elastomérica y soporte lumbar ajustable, pensada para jornadas completas en open plan.',
      keyFeatures: [
        'Mecanismo sincronizado con 4 posiciones de bloqueo',
        'Soporte lumbar regulable en altura',
        'Brazos 4D',
        'Asiento con profundidad ajustable',
      ],
      priceValidUntil: '2027-03-31',
    },
    variants: [
      { frame: 'black', upholstery: 'mesh' },
      { frame: 'white', upholstery: 'mesh' },
      { frame: 'black', upholstery: 'fabric', grade: 'B' },
    ],
    specs: completeSpecs({
      dimensionsJson: { widthIn: 27, depthIn: 26, heightIn: [38, 43] },
      materialsJson: { frame: 'glass-filled nylon', back: 'elastomeric mesh' },
      weightCapacityLbs: 300,
      adjustableHeightRange: { minIn: 16, maxIn: 21 },
      quickship: true,
      quickshipLeadTimeDays: 10,
    }),
    certifications: [
      { standard: 'ANSI_BIFMA_X5_1', status: 'certified' },
      { standard: 'GREENGUARD_GOLD', status: 'certified' },
      { standard: 'LEVEL_2', status: 'pending' },
    ],
    assets: [
      { type: 'tear_sheet', available: true },
      { type: 'white_bg_photo', available: true },
      { type: 'revit', available: false },
      { type: 'price_list', available: true },
    ],
    com: { accepts: true, minYards: '1.50', extraLeadTimeDays: 14 },
  },
  {
    n: 2, // Silla ejecutiva
    product: {
      sku: 'NB-EX-200',
      name: 'Summit Executive Chair',
      officeCategory: 'executive_seating',
      type: 'chair',
      style: 'executive',
      collectionCode: 'SUMMIT',
      basePrice: '1450.00',
      availability: 'made_to_order',
      leadTimeWeeks: 6,
      leadTimeMaxWeeks: 8,
      status: 'active',
      // Sin diseñador, descripción ni vigencia de precio: la ficha los muestra como pendientes.
    },
    variants: [
      { upholstery: 'leather', color: 'espresso' },
      { upholstery: 'leather', color: 'black' },
    ],
    specs: completeSpecs({
      dimensionsJson: { widthIn: 29, depthIn: 30, heightIn: [44, 48] },
      materialsJson: { shell: 'steel', upholstery: 'top-grain leather' },
      weightCapacityLbs: 350,
      warrantyYears: 15,
    }),
    certifications: [
      { standard: 'ANSI_BIFMA_X5_1', status: 'certified' },
      { standard: 'CAL_117', status: 'certified' },
      { standard: 'GREENGUARD', status: 'pending' },
    ],
    assets: [
      { type: 'tear_sheet', available: true },
      { type: 'sketchup', available: false },
      { type: 'epd', available: true },
    ],
    com: { accepts: true, minYards: '2.25', extraLeadTimeDays: 21 },
  },
  {
    n: 3, // Silla de visitante
    product: {
      sku: 'NB-GS-300',
      name: 'Loop Guest Chair',
      officeCategory: 'guest_seating',
      type: 'chair',
      style: 'sled base',
      collectionCode: 'LOOP',
      basePrice: '395.00',
      availability: 'in_stock',
      leadTimeWeeks: 1,
      status: 'active',
      directPurchaseEnabled: true,
    },
    variants: [
      { frame: 'chrome', arms: true },
      { frame: 'chrome', arms: false },
    ],
    specs: completeSpecs({
      dimensionsJson: { widthIn: 23, depthIn: 22, heightIn: 33 },
      materialsJson: { frame: 'chrome steel', seat: 'polypropylene' },
      weightCapacityLbs: 275,
      warrantyYears: 10,
    }),
    certifications: [
      { standard: 'ANSI_BIFMA_X5_1', status: 'certified' },
      { standard: 'TB_117_2013', status: 'pending' },
    ],
    assets: [
      { type: 'white_bg_photo', available: true },
      { type: 'cet', available: true },
    ],
    com: { accepts: false },
  },
  {
    n: 4, // Benching
    product: {
      sku: 'NB-BN-400',
      name: 'Crew Benching System',
      officeCategory: 'benching',
      type: 'bench',
      style: 'open plan',
      collectionCode: 'CREW',
      basePrice: '3200.00',
      enterpriseThreshold: 4,
      availability: 'made_to_order',
      leadTimeWeeks: 8,
      madeToMeasure: true,
      status: 'active',
    },
    variants: [
      { seats: 4, top: 'white laminate' },
      { seats: 6, top: 'white laminate' },
      { seats: 6, top: 'oak veneer' },
    ],
    specs: {
      status: 'pending',
      dimensionsJson: { depthIn: 60, heightIn: 29 },
      materialsJson: { base: 'powder-coated steel' },
      cableManagement: true,
      cableManagementType: 'spine tray',
    },
    certifications: [
      { standard: 'ANSI_BIFMA_X5_5', status: 'pending' },
      { standard: 'LEVEL_1', status: 'pending' },
    ],
    assets: [
      { type: 'tear_sheet', available: false },
      { type: 'cet', available: true },
      { type: 'dwg', available: false },
    ],
  },
  {
    n: 5, // Workstation
    product: {
      sku: 'NB-WS-500',
      name: 'Grid Workstation',
      officeCategory: 'workstation',
      type: 'workstation',
      style: 'panel system',
      collectionCode: 'GRID',
      basePrice: '2650.00',
      enterpriseThreshold: 8,
      availability: 'made_to_order',
      leadTimeWeeks: 7,
      status: 'active',
    },
    variants: [
      { size: '6x6', panelHeightIn: 42 },
      { size: '6x8', panelHeightIn: 53 },
    ],
    specs: completeSpecs({
      dimensionsJson: { widthIn: 72, depthIn: 72, panelHeightIn: [42, 53] },
      materialsJson: { panel: 'fabric-wrapped steel', worksurface: 'HPL' },
      installationRequired: true,
      cableManagement: true,
      cableManagementType: 'raceway',
    }),
    certifications: [
      { standard: 'ANSI_BIFMA_X5_5', status: 'certified' },
      { standard: 'BAA', status: 'certified' },
      { standard: 'GREENGUARD', status: 'pending' },
    ],
    assets: [
      { type: 'cet', available: true },
      { type: 'revit', available: true },
      { type: 'presentation', available: false },
      { type: 'dwg_3d', available: false },
    ],
  },
  {
    n: 6, // Mesa de reunión
    product: {
      sku: 'NB-MT-600',
      name: 'Forum Meeting Table',
      officeCategory: 'meeting_table',
      type: 'table',
      style: 'boat shape',
      collectionCode: 'FORUM',
      basePrice: '2100.00',
      availability: 'made_to_order',
      leadTimeWeeks: 5,
      status: 'active',
    },
    variants: [
      { lengthFt: 8, finish: 'walnut' },
      { lengthFt: 10, finish: 'walnut' },
      { lengthFt: 12, finish: 'white oak' },
    ],
    specs: completeSpecs({
      dimensionsJson: { lengthIn: [96, 144], widthIn: 48, heightIn: 29 },
      materialsJson: { top: 'wood veneer', base: 'steel' },
      installationRequired: true,
      cableManagement: true,
      cableManagementType: 'power/data box',
    }),
    certifications: [
      { standard: 'ANSI_BIFMA_X5_5', status: 'certified' },
      { standard: 'TAA', status: 'not_applicable' },
    ],
    assets: [
      { type: 'tear_sheet', available: true },
      { type: '3d_model', available: false },
    ],
  },
  {
    n: 7, // Credenza
    product: {
      sku: 'NB-ST-700',
      name: 'Ledger Credenza',
      officeCategory: 'storage',
      type: 'credenza',
      style: 'modern',
      collectionCode: 'LEDGER',
      basePrice: '1280.00',
      availability: 'in_stock',
      leadTimeWeeks: 2,
      status: 'active',
      directPurchaseEnabled: true,
    },
    variants: [
      { widthIn: 60, finish: 'walnut' },
      { widthIn: 72, finish: 'graphite' },
    ],
    specs: completeSpecs({
      dimensionsJson: { widthIn: [60, 72], depthIn: 20, heightIn: 29 },
      materialsJson: { case: 'laminate', pulls: 'aluminum' },
    }),
    certifications: [
      { standard: 'ANSI_BIFMA_X5_9', status: 'certified' },
      { standard: 'LEVEL_2', status: 'pending' },
    ],
    assets: [
      { type: 'white_bg_photo', available: true },
      { type: 'tear_sheet', available: true },
      { type: 'manual', available: false },
    ],
  },
  {
    n: 8, // Panel acústico
    product: {
      sku: 'NB-AC-800',
      name: 'Hush Acoustic Panel',
      officeCategory: 'acoustic',
      type: 'panel',
      style: 'wall mounted',
      collectionCode: 'HUSH',
      basePrice: '240.00',
      enterpriseThreshold: 25,
      availability: 'backorder',
      leadTimeWeeks: 9,
      status: 'draft',
    },
    variants: [
      { sizeIn: '24x48', color: 'slate' },
      { sizeIn: '24x48', color: 'sand' },
    ],
    specs: {
      status: 'pending',
      materialsJson: { core: 'PET felt (60% recycled)' },
    },
    certifications: [
      { standard: 'GREENGUARD', status: 'pending' },
      { standard: 'CAL_117', status: 'not_applicable' },
    ],
    assets: [
      { type: 'white_bg_photo', available: false },
      { type: 'video', available: false },
    ],
  },
];

export const seedProducts: InferInsertModel<typeof products>[] = PRODUCTS.map((p) => ({
  id: SEED_IDS.product(p.n),
  tenantId: T,
  ...p.product,
  // 2 productos sin imagen principal: demo del estado "pendiente / solicitar al fabricante".
  mainImageUrl: p.n <= 6 ? assetUrl(p.product.sku, 'main.jpg') : null,
  availabilityUpdatedAt: new Date('2026-12-01T12:00:00Z'),
}));

export const seedVariants: InferInsertModel<typeof productVariants>[] = PRODUCTS.flatMap((p) =>
  p.variants.map((optionsJson, i) => ({
    id: SEED_IDS.variant(p.n, i + 1),
    tenantId: T,
    productId: SEED_IDS.product(p.n),
    optionsJson,
    priceDelta: i === 0 ? '0.00' : `${String(i * 45)}.00`,
    imageUrl: assetUrl(p.product.sku, `variant-${String(i + 1)}.jpg`),
    available: true,
  })),
);

export const seedSpecs: InferInsertModel<typeof productSpecs>[] = PRODUCTS.map((p) => ({
  id: uid('12', p.n),
  tenantId: T,
  productId: SEED_IDS.product(p.n),
  ...p.specs,
}));

export const seedCertifications: InferInsertModel<typeof productCertifications>[] =
  PRODUCTS.flatMap((p) =>
    p.certifications.map((c, i) => ({
      id: uid('13', p.n * 10 + i + 1),
      tenantId: T,
      productId: SEED_IDS.product(p.n),
      standard: c.standard,
      status: c.status,
      documentUrl:
        c.status === 'certified'
          ? assetUrl(p.product.sku, `cert-${c.standard.toLowerCase()}.pdf`)
          : null,
    })),
  );

export const seedAssets: InferInsertModel<typeof productAssets>[] = PRODUCTS.flatMap((p) =>
  p.assets.map((a, i) => ({
    id: uid('14', p.n * 10 + i + 1),
    tenantId: T,
    productId: SEED_IDS.product(p.n),
    type: a.type,
    status: a.available ? ('available' as const) : ('pending' as const),
    fileUrl: a.available ? assetUrl(p.product.sku, `${a.type}.bin`) : null,
    fileName: a.available ? `${p.product.sku}-${a.type}` : null,
    effectiveDate: a.type === 'price_list' && a.available ? '2026-01-01' : null,
  })),
);

export const seedCom: InferInsertModel<typeof productCom>[] = PRODUCTS.flatMap((p) =>
  p.com
    ? [
        {
          id: uid('15', p.n),
          tenantId: T,
          productId: SEED_IDS.product(p.n),
          swatchesJson: p.com.accepts
            ? [
                { name: 'Graphite', code: 'GR-01' },
                { name: 'Sand', code: 'SN-02' },
              ]
            : [],
          ...p.com,
        },
      ]
    : [],
);

export const seedCatalogChanges: InferInsertModel<typeof catalogChanges>[] = [
  {
    id: SEED_IDS.catalogChange,
    tenantId: T,
    versionId: SEED_IDS.catalogVersion,
    productId: SEED_IDS.product(2),
    field: 'base_price',
    oldValue: '1395.00',
    newValue: '1450.00',
    status: 'applied',
  },
];

const QUOTE_LINES = [
  { id: uid('e1', 1), product: 1, variant: 1, quantity: 24, unitPrice: '685.00' },
  { id: uid('e1', 2), product: 6, variant: 2, quantity: 2, unitPrice: '2145.00' },
  { id: uid('e1', 3), product: 7, variant: 1, quantity: 3, unitPrice: '1280.00' },
] as const;

const quoteTotal = QUOTE_LINES.reduce((sum, l) => sum + l.quantity * Number(l.unitPrice), 0);

export const seedQuotes: InferInsertModel<typeof quotes>[] = [
  {
    id: SEED_IDS.quote,
    designerId: SEED_IDS.designer,
    tenantId: T,
    dealerId: SEED_IDS.dealer,
    status: 'submitted',
    total: quoteTotal.toFixed(2),
    currency: 'USD',
    payloadJson: { project: 'Lumen HQ — floor 3', notes: 'Demo seed' },
    formatsJson: ['pdf'],
  },
];

/**
 * Snapshot de la variante (misma regla que `variantLabel` de @gocattalog/domain y que la
 * migración 0018; copia local para no depender del paquete de dominio).
 */
function seedVariantLabel(optionsJson: unknown): string | null {
  if (typeof optionsJson !== 'object' || optionsJson === null || Array.isArray(optionsJson)) {
    return null;
  }
  const parts = Object.entries(optionsJson as Record<string, unknown>)
    .filter(([, v]) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}: ${String(v as string | number | boolean)}`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

function seedProductOf(n: number): ProductSeed {
  const p = PRODUCTS.find((x) => x.n === n);
  if (!p) throw new Error(`Producto semilla ${String(n)} inexistente`);
  return p;
}

export const seedQuoteItems: InferInsertModel<typeof quoteItems>[] = QUOTE_LINES.map((l) => {
  const p = seedProductOf(l.product);
  return {
    id: l.id,
    tenantId: T,
    quoteId: SEED_IDS.quote,
    productId: SEED_IDS.product(l.product),
    variantId: SEED_IDS.variant(l.product, l.variant),
    productName: p.product.name,
    variantName: seedVariantLabel(p.variants[l.variant - 1]),
    quantity: l.quantity,
    unitPrice: l.unitPrice,
  };
});

export const seedAddonRequests: InferInsertModel<typeof addonRequests>[] = [
  {
    id: uid('f0', 1),
    tenantId: T,
    addonType: 'seo',
    status: 'requested',
    amountCents: 150_000,
    currency: 'USD',
    notes: 'Demo: SEO para el catálogo público',
  },
];

/** Categorías que maneja el fabricante demo: las de sus productos (onboarding, paso 4). */
export const seedTenantCategories: InferInsertModel<typeof tenantCategories>[] = [
  ...new Set(PRODUCTS.map((p) => p.product.officeCategory)),
].map((categoryCode) => ({ tenantId: T, categoryCode }));

/**
 * Tarifas logísticas por defecto (Prompt 22) para los tenants del seed: la demo cotiza Full
 * Service y White Glove sin configurar nada. Mismos valores que SERVICE_PRICING_DEFAULTS de
 * @gocattalog/domain (copia local para no depender del paquete de dominio).
 */
const SEED_SERVICE_TIERS = [
  { tier: 'dropoff', baseFeeCents: 0, perItemFeeCents: 0, leadTimeExtraDays: 0 },
  { tier: 'full_service', baseFeeCents: 15_000, perItemFeeCents: 1_500, leadTimeExtraDays: 2 },
  { tier: 'white_glove', baseFeeCents: 30_000, perItemFeeCents: 2_500, leadTimeExtraDays: 5 },
] as const;

export const seedServicePricing: InferInsertModel<typeof tenantServicePricing>[] = [
  SEED_IDS.manufacturer,
  SEED_IDS.dealer,
].flatMap((tenantId, t) =>
  SEED_SERVICE_TIERS.map((row, i) => ({
    id: uid('f6', t * 10 + i + 1),
    tenantId,
    ...row,
    active: true,
  })),
);
