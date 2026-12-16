import { eq, inArray, schema, type AppDatabase } from '@gocattalog/db';
import { SEED_IDS } from '@gocattalog/db/testing';
import { variantLabel } from '@gocattalog/domain';

import { CONFIG_DEMO_PRODUCT_ID, configDemoVariantId } from './configurator-demo';

/**
 * Carrito de la demo (Prompt 21), para María:
 * - vínculo APROBADO con el dealer "Atlas Office Dealers (demo)" → sus cotizaciones se enrutan
 *   al dealer (`dealer_id`);
 * - borrador con Northbeam: Aria ×2 y Ledger ×1 (compra directa), Summit SIN variante y Aria con
 *   COM SIN tela → el Pre-submission Checker bloquea hasta corregirlos o quitarlos;
 * - borrador con Meridian (sin vínculo): precios en banda y "vínculo requerido".
 */

const uid = (prefix: string, n: number) =>
  `${prefix}000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

export const CART_DEMO_IDS = {
  dealerLink: uid('2a', 1),
  northbeamQuote: uid('2b', 1),
  meridianQuote: uid('2b', 2),
  line: (n: number) => uid('2c', n),
} as const;

export async function seedCartDemo(db: AppDatabase): Promise<void> {
  const productIds = [
    SEED_IDS.product(1),
    SEED_IDS.product(2),
    SEED_IDS.product(7),
    CONFIG_DEMO_PRODUCT_ID,
  ];
  const rows = await db
    .select({
      id: schema.products.id,
      tenantId: schema.products.tenantId,
      name: schema.products.name,
      basePrice: schema.products.basePrice,
      currency: schema.products.currency,
    })
    .from(schema.products)
    .where(inArray(schema.products.id, productIds));
  const product = new Map(rows.map((r) => [r.id, r]));
  const aria = product.get(SEED_IDS.product(1));
  const summit = product.get(SEED_IDS.product(2));
  const ledger = product.get(SEED_IDS.product(7));
  const vela = product.get(CONFIG_DEMO_PRODUCT_ID);
  if (!aria || !summit || !ledger) return;
  const variantOptions = async (variantId: string) => {
    const [v] = await db
      .select({ options: schema.productVariants.optionsJson })
      .from(schema.productVariants)
      .where(eq(schema.productVariants.id, variantId));
    return variantLabel(v?.options);
  };

  // Etiquetas antes de la transacción (PGlite: una sola conexión).
  const ariaV1 = SEED_IDS.variant(1, 1);
  const ledgerV1 = SEED_IDS.variant(7, 1);
  const velaV1 = configDemoVariantId(1);
  const [ariaLabel, ledgerLabel, velaLabel] = await Promise.all([
    variantOptions(ariaV1),
    variantOptions(ledgerV1),
    variantOptions(velaV1),
  ]);

  await db.transaction(async (tx) => {
    await tx.insert(schema.designerLinks).values({
      id: CART_DEMO_IDS.dealerLink,
      designerId: SEED_IDS.designer,
      tenantId: SEED_IDS.dealer,
      status: 'approved',
      approvedBy: SEED_IDS.dealerUser,
      approvedAt: new Date('2026-02-01T15:00:00Z'),
      attempts: 1,
      lastAttemptAt: new Date('2026-02-01T14:00:00Z'),
    });

    const nb = aria.tenantId;
    await tx.insert(schema.quotes).values({
      id: CART_DEMO_IDS.northbeamQuote,
      designerId: SEED_IDS.designer,
      tenantId: nb,
      currency: aria.currency,
    });
    const line = (
      n: number,
      p: typeof aria,
      variantId: string | null,
      variantName: string | null,
      quantity: number,
      configurationJson: Record<string, unknown> | null = null,
    ) => ({
      id: CART_DEMO_IDS.line(n),
      tenantId: p.tenantId,
      quoteId: CART_DEMO_IDS.northbeamQuote,
      productId: p.id,
      variantId,
      productName: p.name,
      variantName,
      quantity,
      unitPrice: p.basePrice,
      configurationJson,
      createdAt: new Date(Date.UTC(2026, 11, 10, 12, 0, n)),
    });
    await tx.insert(schema.quoteItems).values([
      line(1, aria, ariaV1, ariaLabel, 2),
      line(2, ledger, ledgerV1, ledgerLabel, 1),
      // Sin variante: el producto tiene variantes → "Falta elegir la variante".
      line(3, summit, null, null, 1),
      // COM elegido sin foto de la tela → "Falta la tela COM".
      line(4, aria, ariaV1, ariaLabel, 1, {
        version: 1,
        variantId: ariaV1,
        com: { fabricKey: null, upcharge: '0.00', upchargePending: true, extraLeadTimeDays: 14 },
      }),
    ]);

    if (vela) {
      await tx.insert(schema.quotes).values({
        id: CART_DEMO_IDS.meridianQuote,
        designerId: SEED_IDS.designer,
        tenantId: vela.tenantId,
        currency: vela.currency,
      });
      await tx.insert(schema.quoteItems).values({
        ...line(5, vela, velaV1, velaLabel, 2),
        quoteId: CART_DEMO_IDS.meridianQuote,
      });
    }
  });
}
