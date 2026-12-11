import { and, eq, schema } from '@gocattalog/db';
import { SEED_IDS } from '@gocattalog/db/testing';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  CONFIG_DEMO_PRODUCT_ID,
  configDemoVariantId,
  seedConfiguratorDemo,
} from './configurator-demo';
import { MATCH_DEMO_TENANT_ID, matchDemoProductId, seedFinderMatchDemo } from './finder-match-demo';
import { createHarness, expectTRPCError, SEED_EMAILS, type Harness } from './testing/harness';

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
  await seedFinderMatchDemo(h.services.db);
  await seedConfiguratorDemo(h.services.db);
});
afterEach(async () => {
  await h.close();
});

const maria = () => h.caller(h.tokenFor(SEED_EMAILS.designer));
const VELA = CONFIG_DEMO_PRODUCT_ID; // base 540 · plazo 1-2 sem · quick-ship 5 días · COM +75 / +10 días
const PIVOT = matchDemoProductId(3); // no acepta COM

/** Vínculo aprobado con Meridian: maria ve precios exactos. */
async function linkMaria() {
  await h.services.db.insert(schema.designerLinks).values({
    designerId: SEED_IDS.designer,
    tenantId: MATCH_DEMO_TENANT_ID,
    status: 'approved',
    approvedAt: new Date('2026-12-01T12:00:00Z'),
  });
}

const sel = (patch: Record<string, string> = {}) => ({
  upholstery: 'mesh',
  frameColor: 'black',
  height: 'standard',
  arms: '4d',
  casters: 'yes',
  ...patch,
});

async function fabricPng() {
  const raw = Buffer.alloc(32 * 32 * 3);
  for (let i = 0; i < raw.length; i += 3) {
    raw[i] = 170;
    raw[i + 1] = (i / 3) % 2 ? 60 : 90;
    raw[i + 2] = 40;
  }
  const png = await sharp(raw, { raw: { width: 32, height: 32, channels: 3 } })
    .png()
    .toBuffer();
  return { mimeType: 'image/png' as const, base64: png.toString('base64') };
}

const lines = () =>
  h.services.db.select().from(schema.quoteItems).where(eq(schema.quoteItems.productId, VELA));

describe('productSheet.configuration', () => {
  it('selectores de silla, cada configuración con precio, imagen y quick-ship (precio exacto)', async () => {
    await linkMaria();
    const c = await maria().productSheet.configuration({ productId: VELA });
    expect(c.visibility).toBe('exact');
    expect(c.selectors.map((s) => s.code)).toEqual([
      'upholstery',
      'frameColor',
      'height',
      'arms',
      'casters',
    ]);
    expect(c.selectors.find((s) => s.code === 'frameColor')?.values).toEqual([
      'black',
      'graphite',
      'white',
    ]);
    expect(c.defaultSelection).toEqual(sel());
    const byId = new Map(c.variants.map((v) => [v.id, v]));
    expect(byId.get(configDemoVariantId(1))).toMatchObject({
      price: '540.00',
      priceWithCom: '615.00',
      quickship: true,
      imageUrl: '/demo/configurator/vela-black-mesh.svg',
    });
    expect(byId.get(configDemoVariantId(2))).toMatchObject({
      price: '600.00',
      priceWithCom: '675.00',
      quickship: true,
      imageUrl: '/demo/configurator/vela-white-mesh.svg',
    });
    // La estructura grafito no sale en quick-ship.
    expect(byId.get(configDemoVariantId(3))).toMatchObject({ price: '565.00', quickship: false });
    expect(c.com).toEqual({
      accepts: true,
      extraLeadTimeDays: 10,
      minYards: '1.25',
      upcharge: '75.00',
      upchargePending: false,
    });
    expect(c.leadTime).toEqual({ minWeeks: 1, maxWeeks: 2 });
    expect(c.quickshipDays).toBe(5);
  });

  it('sin vínculo aprobado: totales en banda y sin revelar el cargo COM exacto', async () => {
    const c = await maria().productSheet.configuration({ productId: VELA });
    expect(c.visibility).toBe('from');
    const v2 = c.variants.find((v) => v.id === configDemoVariantId(2));
    expect(v2).toMatchObject({ price: '600.00', priceWithCom: '650.00' });
    expect(c.variants.find((v) => v.id === configDemoVariantId(1))?.price).toBe('500.00');
    expect(c.com?.upcharge).toBeNull();
  });

  it('preselecciona la variante pedida (p. ej. la del Finder)', async () => {
    const c = await maria().productSheet.configuration({
      productId: VELA,
      variantId: configDemoVariantId(4),
    });
    expect(c.defaultSelection).toEqual(sel({ upholstery: 'fabric' }));
  });
});

describe('productSheet.addToQuote con configuración', () => {
  it('guarda la variante exacta, su precio y la configuración completa', async () => {
    await linkMaria();
    const r = await maria().productSheet.addToQuote({
      productId: VELA,
      quantity: 2,
      configuration: { selection: sel({ frameColor: 'white' }) },
    });
    expect(r).toMatchObject({
      variantId: configDemoVariantId(2),
      unitPrice: '600.00',
      productQuantity: 2,
    });
    const [line] = await lines();
    expect(line).toMatchObject({
      variantId: configDemoVariantId(2),
      unitPrice: '600.00',
      quantity: 2,
    });
    expect(line?.configurationJson).toMatchObject({
      sku: 'MS-VELA-TS',
      variantId: configDemoVariantId(2),
      selection: sel({ frameColor: 'white' }),
      com: null,
      price: { base: '540.00', variantDelta: '60.00', comUpcharge: '0.00', unit: '600.00' },
      leadTime: { minWeeks: 1, maxWeeks: 2, comWeeks: 0 },
      quickship: true,
    });
    const [quote] = await h.services.db
      .select()
      .from(schema.quotes)
      .where(eq(schema.quotes.id, r.quoteId));
    expect(quote?.total).toBe('1200.00');
    // La misma configuración suma cantidad en la misma línea.
    await maria().productSheet.addToQuote({
      productId: VELA,
      quantity: 1,
      configuration: { selection: sel({ frameColor: 'white' }) },
    });
    expect(await lines()).toHaveLength(1);
    expect((await lines())[0]?.quantity).toBe(3);
  });

  it('COM: sube la tela, suma el cargo y +2 semanas, quita quick-ship; es otra línea', async () => {
    await linkMaria();
    const fabric = await maria().productSheet.uploadComFabric({
      productId: VELA,
      image: await fabricPng(),
    });
    expect(fabric.viewUrl).toMatch(/^\/api\/space-photos\/file\?token=/);
    const stored = await h.services.spacePhotos.read(
      `${SEED_IDS.designer}/com-${fabric.fabricId}.jpg`,
    );
    expect(stored && (await sharp(stored).metadata()).format).toBe('jpeg');

    await maria().productSheet.addToQuote({
      productId: VELA,
      quantity: 1,
      configuration: { selection: sel() },
    });
    const r = await maria().productSheet.addToQuote({
      productId: VELA,
      quantity: 4,
      configuration: { selection: sel(), com: { fabricId: fabric.fabricId } },
    });
    expect(r.unitPrice).toBe('615.00'); // 540 + 0 + 75 COM
    const all = await lines();
    expect(all).toHaveLength(2);
    const com = all.find((l) => l.quantity === 4);
    expect(com?.configurationJson).toMatchObject({
      com: {
        fabricKey: `${SEED_IDS.designer}/com-${fabric.fabricId}.jpg`,
        upcharge: '75.00',
        extraLeadTimeDays: 10,
      },
      leadTime: { minWeeks: 1, maxWeeks: 2, comWeeks: 2, totalMinWeeks: 3, totalMaxWeeks: 4 },
      quickship: false,
    });
  });

  it('combinación inexistente o sin configurar → rechazada en el servidor, nada se guarda', async () => {
    await expectTRPCError(
      maria().productSheet.addToQuote({
        productId: VELA,
        quantity: 1,
        configuration: { selection: sel({ upholstery: 'fabric', frameColor: 'white' }) },
      }),
      'BAD_REQUEST',
      'COMBINATION_UNAVAILABLE',
    );
    await expectTRPCError(
      maria().productSheet.addToQuote({ productId: VELA, quantity: 1 }),
      'BAD_REQUEST',
      'CONFIGURATION_REQUIRED',
    );
    await expectTRPCError(
      maria().productSheet.addToQuote({
        productId: VELA,
        quantity: 1,
        // @ts-expect-error: el precio nunca viene del cliente.
        configuration: { selection: sel(), unitPrice: '1.00' },
      }),
      'BAD_REQUEST',
    );
    expect(await lines()).toHaveLength(0);
    expect(
      await h.services.db
        .select()
        .from(schema.quotes)
        .where(
          and(
            eq(schema.quotes.designerId, SEED_IDS.designer),
            eq(schema.quotes.tenantId, MATCH_DEMO_TENANT_ID),
          ),
        ),
    ).toHaveLength(0);
  });

  it('COM: producto que no lo acepta, tela ajena o archivo que no es imagen → rechazado', async () => {
    await expectTRPCError(
      maria().productSheet.uploadComFabric({ productId: PIVOT, image: await fabricPng() }),
      'BAD_REQUEST',
      'COM_NOT_ACCEPTED',
    );
    await expectTRPCError(
      maria().productSheet.addToQuote({
        productId: VELA,
        quantity: 1,
        configuration: {
          selection: sel(),
          com: { fabricId: '99999999-9999-4999-8999-999999999999' },
        },
      }),
      'BAD_REQUEST',
      'COM_FABRIC_NOT_FOUND',
    );
    await expectTRPCError(
      maria().productSheet.uploadComFabric({
        productId: VELA,
        image: {
          mimeType: 'image/png',
          base64: Buffer.from('no soy una imagen').toString('base64'),
        },
      }),
      'BAD_REQUEST',
      'INVALID_FABRIC_IMAGE',
    );
  });
});
