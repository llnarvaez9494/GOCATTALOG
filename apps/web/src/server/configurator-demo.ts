import { eq, schema, type AppDatabase } from '@gocattalog/db';

import { matchDemoProductId } from './finder-match-demo';

/**
 * Datos de demostración del configurador (Prompt 17): la "Vela Mesh Task Chair" del catálogo
 * demo de Meridian pasa a tener una matriz real de opciones (tapizado, color de estructura,
 * altura, apoyabrazos, ruedas), imágenes por combinación servidas por la propia app
 * (/demo/configurator/*.svg, mismo origen: la tela COM se puede aplicar en un canvas), quick-ship
 * solo en algunas configuraciones y un cargo por COM.
 * Solo lo usan el modo demo local y los tests. Debe correr ANTES de indexar los embeddings.
 */

const uid = (prefix: string, n: number) =>
  `${prefix}000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

export const CONFIG_DEMO_PRODUCT_ID = matchDemoProductId(1);
export const configDemoVariantId = (n: number) => uid('25', n);
const img = (file: string) => `/demo/configurator/${file}.svg`;

export const CONFIG_DEMO_COM_UPCHARGE = '75.00';

/** Combinaciones que existen (cualquier otra = "Combinación no disponible"). */
export const CONFIG_DEMO_VARIANTS = [
  {
    n: 1,
    options: { upholstery: 'mesh', frame: 'black', height: 'standard', arms: '4D', casters: true },
    priceDelta: '0.00',
    image: 'vela-black-mesh',
    quickship: null,
  },
  {
    n: 2,
    options: { upholstery: 'mesh', frame: 'white', height: 'standard', arms: '4D', casters: true },
    priceDelta: '60.00',
    image: 'vela-white-mesh',
    quickship: null,
  },
  {
    n: 3,
    options: {
      upholstery: 'mesh',
      frame: 'graphite',
      height: 'standard',
      arms: '4D',
      casters: true,
    },
    priceDelta: '25.00',
    image: 'vela-graphite-mesh',
    quickship: false,
  },
  {
    n: 4,
    options: {
      upholstery: 'fabric',
      frame: 'black',
      height: 'standard',
      arms: '4D',
      casters: true,
    },
    priceDelta: '120.00',
    image: 'vela-black-fabric',
    quickship: false,
  },
  {
    n: 5,
    options: {
      upholstery: 'fabric',
      frame: 'graphite',
      height: 'standard',
      arms: '2D',
      casters: true,
    },
    priceDelta: '90.00',
    image: 'vela-graphite-fabric',
    quickship: false,
  },
  {
    n: 6,
    options: {
      upholstery: 'mesh',
      frame: 'black',
      height: 'standard',
      arms: 'none',
      casters: false,
    },
    priceDelta: '-80.00',
    image: 'vela-black-mesh',
    quickship: null,
  },
  {
    n: 7,
    options: { upholstery: 'mesh', frame: 'black', height: 'sit-stand', arms: '4D', casters: true },
    priceDelta: '180.00',
    image: 'vela-black-mesh-tall',
    quickship: false,
  },
] as const;

export async function seedConfiguratorDemo(db: AppDatabase): Promise<void> {
  const productId = CONFIG_DEMO_PRODUCT_ID;
  const [product] = await db
    .select({ tenantId: schema.products.tenantId })
    .from(schema.products)
    .where(eq(schema.products.id, productId))
    .limit(1);
  if (!product) return;
  await db.transaction(async (tx) => {
    await tx
      .update(schema.products)
      .set({ mainImageUrl: img('vela-black-mesh') })
      .where(eq(schema.products.id, productId));
    // Las variantes de color del demo de Match se reemplazan por la matriz del configurador.
    await tx.delete(schema.productVariants).where(eq(schema.productVariants.productId, productId));
    await tx.insert(schema.productVariants).values(
      CONFIG_DEMO_VARIANTS.map((v) => ({
        id: configDemoVariantId(v.n),
        tenantId: product.tenantId,
        productId,
        optionsJson: v.options,
        priceDelta: v.priceDelta,
        imageUrl: img(v.image),
        available: true,
        quickship: v.quickship,
        // Orden estable en el configurador.
        createdAt: new Date(Date.UTC(2026, 11, 1, 12, 0, v.n)),
      })),
    );
    await tx
      .update(schema.productCom)
      .set({ upcharge: CONFIG_DEMO_COM_UPCHARGE })
      .where(eq(schema.productCom.productId, productId));
  });
}
