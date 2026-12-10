import { schema, type AppDatabase } from '@gocattalog/db';

/**
 * Catálogo de demostración para Finder Match (Prompt 14): un segundo fabricante con varias
 * sillas operativas (y algunas de otras categorías), cada una con variantes de color. Así la
 * búsqueda tiene con qué agrupar por producto padre y re-rankear por disponibilidad y plazo.
 * Solo lo usan el modo demo local y los tests; NO forma parte del seed base.
 */

const uid = (prefix: string, n: number) =>
  `${prefix}000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

export const MATCH_DEMO_TENANT_ID = uid('a0', 9);
export const matchDemoProductId = (n: number) => uid('20', n);

const imageUrl = (sku: string, file: string) =>
  `https://assets.example.com/demo/${sku.toLowerCase()}/${file}`;

type Availability = 'in_stock' | 'made_to_order';
interface DemoProduct {
  n: number;
  sku: string;
  name: string;
  category: string;
  style: string;
  basePrice: string;
  availability: Availability;
  lead: [number, number];
  quickshipDays: number | null;
  baaTaa: boolean;
  adjustable: boolean;
  com: boolean;
  certs: string[];
  colors: string[];
}

export const MATCH_DEMO_PRODUCTS: DemoProduct[] = [
  {
    n: 1,
    sku: 'MS-VELA-TS',
    name: 'Vela Mesh Task Chair',
    category: 'task_seating',
    style: 'ergonomic',
    basePrice: '540.00',
    availability: 'in_stock',
    lead: [1, 2],
    quickshipDays: 5,
    baaTaa: true,
    adjustable: true,
    com: true,
    certs: ['ANSI_BIFMA_X5_1', 'LEVEL_2'],
    colors: ['graphite', 'arctic', 'navy', 'sage'],
  },
  {
    n: 2,
    sku: 'MS-ORBIT-TS',
    name: 'Orbit Task Chair',
    category: 'task_seating',
    style: 'ergonomic',
    basePrice: '610.00',
    availability: 'made_to_order',
    lead: [6, 8],
    quickshipDays: null,
    baaTaa: false,
    adjustable: true,
    com: true,
    certs: ['ANSI_BIFMA_X5_1', 'GREENGUARD'],
    colors: ['black', 'cobalt', 'stone'],
  },
  {
    n: 3,
    sku: 'MS-PIVOT-ST',
    name: 'Pivot Drafting Stool',
    category: 'task_seating',
    style: 'drafting',
    basePrice: '420.00',
    availability: 'in_stock',
    lead: [2, 3],
    quickshipDays: null,
    baaTaa: true,
    adjustable: true,
    com: false,
    certs: ['CAL_117'],
    colors: ['black', 'white'],
  },
  {
    n: 4,
    sku: 'MS-LUMEN-PRO',
    name: 'Lumen Task Pro',
    category: 'task_seating',
    style: 'ergonomic',
    basePrice: '890.00',
    availability: 'made_to_order',
    lead: [8, 10],
    quickshipDays: 15,
    baaTaa: true,
    adjustable: true,
    com: true,
    certs: ['ANSI_BIFMA_X5_1', 'LEVEL_3', 'GREENGUARD_GOLD'],
    colors: ['onyx', 'fog', 'terracotta', 'moss', 'ink'],
  },
  {
    n: 5,
    sku: 'MS-NIMBUS-247',
    name: 'Nimbus 24/7 Intensive Chair',
    category: 'task_seating',
    style: 'intensive use',
    basePrice: '1250.00',
    availability: 'made_to_order',
    lead: [10, 12],
    quickshipDays: null,
    baaTaa: false,
    adjustable: true,
    com: false,
    certs: ['ANSI_BIFMA_X5_1', 'CAL_117'],
    colors: ['black', 'charcoal'],
  },
  {
    n: 6,
    sku: 'MS-ARC-BASIC',
    name: 'Arc Mesh Basic',
    category: 'task_seating',
    style: 'value',
    basePrice: '295.00',
    availability: 'in_stock',
    lead: [1, 1],
    quickshipDays: 3,
    baaTaa: false,
    adjustable: false,
    com: false,
    certs: ['GREENGUARD'],
    colors: ['black', 'grey', 'blue'],
  },
  {
    n: 7,
    sku: 'MS-REGENT-EX',
    name: 'Regent Executive Chair',
    category: 'executive_seating',
    style: 'executive',
    basePrice: '1680.00',
    availability: 'made_to_order',
    lead: [8, 10],
    quickshipDays: null,
    baaTaa: true,
    adjustable: true,
    com: true,
    certs: ['ANSI_BIFMA_X5_1'],
    colors: ['cognac', 'black'],
  },
  {
    n: 8,
    sku: 'MS-HALO-GS',
    name: 'Halo Guest Chair',
    category: 'guest_seating',
    style: 'sled base',
    basePrice: '330.00',
    availability: 'in_stock',
    lead: [2, 3],
    quickshipDays: 7,
    baaTaa: false,
    adjustable: false,
    com: true,
    certs: ['ANSI_BIFMA_X5_1'],
    colors: ['oat', 'slate', 'rust'],
  },
];

/** Inserta el fabricante y su catálogo publicado (idempotente: ON CONFLICT DO NOTHING). */
export async function seedFinderMatchDemo(db: AppDatabase): Promise<void> {
  const T = MATCH_DEMO_TENANT_ID;
  await db
    .insert(schema.tenants)
    .values({
      id: T,
      name: 'Meridian Seating (demo)',
      contactEmail: 'catalog@meridian.example.com',
      currency: 'USD',
      subscriptionStatus: 'active',
      subscriptionPlan: 'manufacturer_annual',
      onboardingStep: 6,
      onboardingCompletedAt: new Date('2026-02-01T15:00:00Z'),
    })
    .onConflictDoNothing();
  for (const p of MATCH_DEMO_PRODUCTS) {
    const productId = matchDemoProductId(p.n);
    await db
      .insert(schema.products)
      .values({
        id: productId,
        tenantId: T,
        sku: p.sku,
        name: p.name,
        officeCategory: p.category,
        type: 'chair',
        style: p.style,
        basePrice: p.basePrice,
        availability: p.availability,
        leadTimeWeeks: p.lead[0],
        leadTimeMaxWeeks: p.lead[1],
        availabilityUpdatedAt: new Date('2026-12-01T12:00:00Z'),
        status: 'active',
        mainImageUrl: imageUrl(p.sku, 'main.jpg'),
      })
      .onConflictDoNothing();
    await db
      .insert(schema.productVariants)
      .values(
        p.colors.map((color, i) => ({
          id: uid('21', p.n * 10 + i + 1),
          tenantId: T,
          productId,
          optionsJson: { color },
          priceDelta: i === 0 ? '0.00' : `${String(i * 25)}.00`,
          imageUrl: imageUrl(p.sku, `variant-${String(i + 1)}.jpg`),
          available: true,
        })),
      )
      .onConflictDoNothing();
    await db
      .insert(schema.productSpecs)
      .values({
        id: uid('22', p.n),
        tenantId: T,
        productId,
        status: 'pending',
        quickship: p.quickshipDays !== null,
        quickshipLeadTimeDays: p.quickshipDays,
        baaTaaCompliant: p.baaTaa,
        adjustableHeightRange: p.adjustable ? { minIn: 16, maxIn: 21 } : { adjustable: false },
      })
      .onConflictDoNothing();
    await db
      .insert(schema.productCertifications)
      .values(
        p.certs.map((standard, i) => ({
          id: uid('23', p.n * 10 + i + 1),
          tenantId: T,
          productId,
          standard,
          status: 'certified' as const,
          documentUrl: imageUrl(p.sku, `cert-${standard.toLowerCase()}.pdf`),
        })),
      )
      .onConflictDoNothing();
    await db
      .insert(schema.productCom)
      .values({
        id: uid('24', p.n),
        tenantId: T,
        productId,
        accepts: p.com,
        ...(p.com ? { minYards: '1.25', extraLeadTimeDays: 10 } : {}),
      })
      .onConflictDoNothing();
  }
}
