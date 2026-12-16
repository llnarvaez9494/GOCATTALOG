import { and, eq, schema, sql } from '@gocattalog/db';
import { SEED_IDS } from '@gocattalog/db/testing';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { comFabricKey } from './configurator';
import {
  CONFIG_DEMO_PRODUCT_ID,
  configDemoVariantId,
  seedConfiguratorDemo,
} from './configurator-demo';
import { MATCH_DEMO_TENANT_ID, seedFinderMatchDemo } from './finder-match-demo';
import { createHarness, expectTRPCError, SEED_EMAILS, type Harness } from './testing/harness';

/**
 * Carrito de cotización y checkout (Prompt 21). María tiene vínculo aprobado con Northbeam
 * (seed); Atlas es un tenant dealer del seed.
 */

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(async () => {
  await h.close();
});

const maria = () => h.caller(h.tokenFor(SEED_EMAILS.designer));
/** Un segundo diseñador real (rol designer): para probar la propiedad, no el guard de rol. */
async function otherDesigner() {
  const email = 'alex@otro-estudio.example.com';
  await h.caller(null).auth.signUp({ email, password: 'Clave-larga-123' });
  h.auth.verify(email);
  return h.caller(h.tokenFor(email));
}
const NB = SEED_IDS.manufacturer;
const ARIA = SEED_IDS.product(1); // 685 · compra directa · COM acepta (recargo pendiente)
const SUMMIT = SEED_IDS.product(2); // 1450 · SIN compra directa
const LEDGER = SEED_IDS.product(7); // 1280 · compra directa
const ARIA_BASE = { selection: { upholstery: 'mesh', frameColor: 'black', 'x:grade': '' } };
const contact = {
  name: 'María Lumen',
  email: 'maria@studio-lumen.example.com',
  company: 'Studio Lumen',
  state: 'Texas',
};

async function addAria(quantity = 2) {
  return maria().productSheet.addToQuote({ productId: ARIA, quantity, configuration: ARIA_BASE });
}

/** Ítem insertado directo (casos que la ficha ya no permite: sin variante, COM sin tela…). */
async function insertLine(
  quoteId: string,
  line: {
    productId: string;
    variantId: string | null;
    name: string;
    quantity: number;
    unitPrice: string;
    configurationJson?: Record<string, unknown>;
  },
) {
  const [row] = await h.services.db
    .insert(schema.quoteItems)
    .values({
      tenantId: NB,
      quoteId,
      productId: line.productId,
      variantId: line.variantId,
      productName: line.name,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      configurationJson: line.configurationJson ?? null,
    })
    .returning({ id: schema.quoteItems.id });
  return row?.id ?? '';
}

async function cart() {
  return maria().cart.get();
}

async function section(quoteId: string) {
  const s = (await cart()).sections.find((x) => x.quoteId === quoteId);
  if (!s) throw new Error('sección no encontrada');
  return s;
}

async function quoteRow(quoteId: string) {
  const [q] = await h.services.db.select().from(schema.quotes).where(eq(schema.quotes.id, quoteId));
  return q;
}

async function auditFor(quoteId: string) {
  return h.services.db
    .select({ action: schema.auditLog.action, metadata: schema.auditLog.metadataJson })
    .from(schema.auditLog)
    .where(eq(schema.auditLog.targetId, quoteId));
}

async function linkDealer(
  tenantId: string,
  approvedAt: Date,
  status: 'approved' | 'pending' = 'approved',
) {
  await h.services.db.insert(schema.designerLinks).values({
    designerId: SEED_IDS.designer,
    tenantId,
    status,
    approvedAt: status === 'approved' ? approvedAt : null,
  });
}

async function fabricPng() {
  const png = await sharp({
    create: { width: 24, height: 24, channels: 3, background: { r: 120, g: 60, b: 40 } },
  })
    .png()
    .toBuffer();
  return { mimeType: 'image/png' as const, base64: png.toString('base64') };
}

describe('carrito: ítems y cantidades', () => {
  it('muestra producto, variante, cantidad y precio; cambia cantidades y recalcula', async () => {
    const add = await addAria(2);
    const s = await section(add.quoteId);
    expect(s.tenant.name).toBe('Northbeam Contract (demo)');
    expect(s.priceVisibility).toBe('exact');
    expect(s.lines).toHaveLength(1);
    expect(s.lines[0]).toMatchObject({
      productName: 'Aria Task Chair',
      variantName: 'frame: black · upholstery: mesh',
      quantity: 2,
      unitPrice: '685.00',
      lineTotal: '1370.00',
      enterprise: false,
      issues: [],
    });
    expect(s).toMatchObject({ subtotal: '1370.00', total: '1370.00', canSubmit: true });
    expect(await maria().cart.count()).toEqual({ lines: 1, units: 2 });

    await maria().cart.updateQuantity({ lineId: add.lineId, quantity: 5 });
    expect((await section(add.quoteId)).total).toBe('3425.00');
    expect((await quoteRow(add.quoteId))?.total).toBe('3425.00');
    await expectTRPCError(
      maria().cart.updateQuantity({ lineId: add.lineId, quantity: 0 }),
      'BAD_REQUEST',
    );
    // Un fabricante no usa el carrito (guard de rol).
    const manufacturer = h.caller(h.tokenFor(SEED_EMAILS.manufacturer));
    await expectTRPCError(
      manufacturer.cart.updateQuantity({ lineId: add.lineId, quantity: 3 }),
      'FORBIDDEN',
    );
  });

  it('otro DISEÑADOR no lee ni toca el carrito ajeno (NOT_FOUND en todo)', async () => {
    const add = await addAria(2);
    const other = await otherDesigner();
    expect((await other.cart.get()).sections).toEqual([]);
    const { fabricId } = await other.productSheet.uploadComFabric({
      productId: ARIA,
      image: await fabricPng(),
    });
    // Una a una (thunks): ninguna promesa queda rechazada sin esperar.
    for (const call of [
      () => other.cart.updateQuantity({ lineId: add.lineId, quantity: 3 }),
      () => other.cart.removeLine({ lineId: add.lineId }),
      () => other.cart.setServiceTier({ quoteId: add.quoteId, serviceTier: 'full_service' }),
      () => other.cart.attachComFabric({ lineId: add.lineId, fabricId }),
      () => other.quotes.submitFormal({ quoteId: add.quoteId, contact, expectedTotal: '1370.00' }),
      () => other.quotes.receipt({ quoteId: add.quoteId }),
    ]) {
      await expectTRPCError(call(), 'NOT_FOUND');
    }
    // Nada cambió en el carrito de María.
    const s = await section(add.quoteId);
    expect(s.lines[0]?.quantity).toBe(2);
    expect(s.serviceTier).toBe('dropoff');
  });

  it('sumar a una línea no pasa del máximo por línea (10.000)', async () => {
    await addAria(9_999);
    await expectTRPCError(addAria(2), 'BAD_REQUEST', 'QUOTE_QUANTITY_TOO_LARGE');
  });

  it('"Elegir variante": la ficha reemplaza la línea sin variante del carrito', async () => {
    const add = await addAria(1);
    const bare = await insertLine(add.quoteId, {
      productId: SUMMIT,
      variantId: null,
      name: 'Summit Executive Chair',
      quantity: 3,
      unitPrice: '1450.00',
    });
    expect((await section(add.quoteId)).canSubmit).toBe(false);
    const fixed = await maria().productSheet.addToQuote({
      productId: SUMMIT,
      quantity: 3,
      configuration: { selection: { upholstery: 'leather', frameColor: 'espresso' } },
      replaceLineId: bare,
    });
    const s = await section(add.quoteId);
    expect(s.lines.map((l) => l.id)).not.toContain(bare);
    expect(s.lines.find((l) => l.id === fixed.lineId)).toMatchObject({
      productName: 'Summit Executive Chair',
      quantity: 3,
      issues: [],
    });
    expect(s.canSubmit).toBe(true);
    // Otro producto u otra línea ajena: no se borra nada.
    const ledger = await insertLine(add.quoteId, {
      productId: LEDGER,
      variantId: null,
      name: 'Ledger Credenza',
      quantity: 1,
      unitPrice: '1280.00',
    });
    await expectTRPCError(
      maria().productSheet.addToQuote({
        productId: ARIA,
        quantity: 1,
        configuration: ARIA_BASE,
        replaceLineId: ledger,
      }),
      'CONFLICT',
      'CART_LINE_NOT_FOUND',
    );
    expect((await section(add.quoteId)).lines.map((l) => l.id)).toContain(ledger);
  });

  it('reemplazo: misma configuración fija la cantidad; línea ya reemplazada → CONFLICT', async () => {
    const add = await addAria(2);
    // Reemplazar la línea por SU MISMA configuración: la cantidad queda en la pedida, no se suma.
    const same = await maria().productSheet.addToQuote({
      productId: ARIA,
      quantity: 2,
      configuration: ARIA_BASE,
      replaceLineId: add.lineId,
    });
    expect(same.productQuantity).toBe(2);
    // Una segunda pestaña con un reemplazo viejo (la línea ya no existe) no suma a ciegas.
    await maria().cart.removeLine({ lineId: add.lineId });
    await expectTRPCError(
      maria().productSheet.addToQuote({
        productId: ARIA,
        quantity: 2,
        configuration: ARIA_BASE,
        replaceLineId: add.lineId,
      }),
      'CONFLICT',
      'CART_LINE_NOT_FOUND',
    );
  });

  it('almacenamiento caído: el carrito se sigue viendo; el checkout no perdona', async () => {
    const add = await addAria(1);
    const { fabricId } = await maria().productSheet.uploadComFabric({
      productId: ARIA,
      image: await fabricPng(),
    });
    const comLine = await insertLine(add.quoteId, {
      productId: ARIA,
      variantId: SEED_IDS.variant(1, 1),
      name: 'Aria Task Chair',
      quantity: 1,
      unitPrice: '685.00',
      configurationJson: { version: 1, com: { fabricKey: null } },
    });
    await maria().cart.attachComFabric({ lineId: comLine, fabricId });
    const storage = h.services.spacePhotos;
    const original = storage.exists.bind(storage);
    storage.exists = () => Promise.reject(new Error('Supabase Storage respondió 503'));
    try {
      const s = await section(add.quoteId);
      expect(s.lines.find((l) => l.id === comLine)?.issues).toEqual([]);
      await expect(
        maria().quotes.submitFormal({ quoteId: add.quoteId, contact, expectedTotal: s.total }),
      ).rejects.toThrow();
    } finally {
      storage.exists = original;
    }
  });

  it('quitar un ítem solo en borrador; enviado, la base lo impide', async () => {
    const add = await addAria(1);
    const ledger = await insertLine(add.quoteId, {
      productId: LEDGER,
      variantId: SEED_IDS.variant(7, 1),
      name: 'Ledger Credenza',
      quantity: 1,
      unitPrice: '1280.00',
    });
    await maria().cart.removeLine({ lineId: ledger });
    expect((await section(add.quoteId)).lines.map((l) => l.productName)).toEqual([
      'Aria Task Chair',
    ]);
    await maria().quotes.submitFormal({ quoteId: add.quoteId, contact, expectedTotal: '685.00' });
    await expectTRPCError(
      maria().cart.removeLine({ lineId: add.lineId }),
      'CONFLICT',
      'QUOTE_NOT_DRAFT',
    );
    await expect(
      h.services.db.execute(sql`DELETE FROM quote_items WHERE id = ${add.lineId}`),
    ).rejects.toThrow();
  });

  it('badge "Cotización Enterprise" desde el umbral del producto (10)', async () => {
    const add = await addAria(9);
    expect((await section(add.quoteId)).lines[0]?.enterprise).toBe(false);
    await maria().cart.updateQuantity({ lineId: add.lineId, quantity: 10 });
    const s = await section(add.quoteId);
    expect(s.lines[0]?.enterprise).toBe(true);
    expect(s.enterprise).toBe(true);
  });

  it('un solo carrito por fabricante, aun con pedidos simultáneos', async () => {
    const [a, b] = await Promise.all([addAria(1), addAria(1)]);
    expect(a.quoteId).toBe(b.quoteId);
    const drafts = await h.services.db
      .select({ id: schema.quotes.id })
      .from(schema.quotes)
      .where(
        and(eq(schema.quotes.designerId, SEED_IDS.designer), eq(schema.quotes.status, 'draft')),
      );
    expect(drafts).toHaveLength(1);
  });
});

describe('Pre-submission Checker', () => {
  it('bloquea sin variante: el envío falla y no cambia nada', async () => {
    const add = await addAria(1);
    await insertLine(add.quoteId, {
      productId: SUMMIT,
      variantId: null,
      name: 'Summit Executive Chair',
      quantity: 1,
      unitPrice: '1450.00',
    });
    const s = await section(add.quoteId);
    expect(s.canSubmit).toBe(false);
    expect(s.lines.find((l) => l.productId === SUMMIT)?.issues).toEqual(['VARIANT_REQUIRED']);
    await expectTRPCError(
      maria().quotes.submitFormal({ quoteId: add.quoteId, contact, expectedTotal: s.total }),
      'PRECONDITION_FAILED',
      'QUOTE_BLOCKED',
    );
    expect((await quoteRow(add.quoteId))?.status).toBe('draft');
    expect(await auditFor(add.quoteId)).toEqual([]);
  });

  it('bloquea con COM sin tela; subir la tela desde el carrito lo resuelve', async () => {
    const add = await addAria(1);
    const comLine = await insertLine(add.quoteId, {
      productId: ARIA,
      variantId: SEED_IDS.variant(1, 1),
      name: 'Aria Task Chair',
      quantity: 1,
      unitPrice: '685.00',
      configurationJson: { version: 1, com: { fabricKey: null } },
    });
    let s = await section(add.quoteId);
    expect(s.lines.find((l) => l.id === comLine)?.issues).toEqual(['COM_FABRIC_MISSING']);
    expect(s.canSubmit).toBe(false);

    const { fabricId } = await maria().productSheet.uploadComFabric({
      productId: ARIA,
      image: await fabricPng(),
    });
    await maria().cart.attachComFabric({ lineId: comLine, fabricId });
    s = await section(add.quoteId);
    expect(s.lines.find((l) => l.id === comLine)).toMatchObject({
      issues: [],
      com: { selected: true, fabricPending: false, upchargePending: true },
    });
    expect(s.canSubmit).toBe(true);

    // Si la foto desaparece del almacenamiento, el checker del carrito ya lo muestra…
    await h.services.spacePhotos.remove(comFabricKey(SEED_IDS.designer, fabricId));
    const gone = await section(add.quoteId);
    expect(gone.lines.find((l) => l.id === comLine)?.issues).toEqual(['COM_FABRIC_MISSING']);
    expect(gone.canSubmit).toBe(false);
    // …y el servidor bloquea al enviar (aunque el cliente usara una vista vieja).
    await expectTRPCError(
      maria().quotes.submitFormal({ quoteId: add.quoteId, contact, expectedTotal: s.total }),
      'PRECONDITION_FAILED',
      'QUOTE_BLOCKED',
    );
  });
});

describe('servicio logístico (tiers por fabricante, Prompt 22)', () => {
  it('3 tiers con la tarifa del fabricante: base + por artículo × unidades, sumado al total', async () => {
    const add = await addAria(3);
    let s = await section(add.quoteId);
    expect(s.serviceTier).toBe('dropoff');
    expect(s.serviceOptions).toEqual([
      expect.objectContaining({
        tier: 'dropoff',
        available: true,
        cost: '0.00',
        leadTimeExtraDays: 0,
      }),
      expect.objectContaining({
        tier: 'full_service',
        available: true,
        cost: '195.00',
        leadTimeExtraDays: 2,
      }),
      expect.objectContaining({
        tier: 'white_glove',
        available: true,
        cost: '375.00',
        leadTimeExtraDays: 5,
      }),
    ]);
    await maria().cart.setServiceTier({ quoteId: add.quoteId, serviceTier: 'full_service' });
    s = await section(add.quoteId);
    expect(s).toMatchObject({
      serviceTier: 'full_service',
      serviceCost: '195.00',
      serviceLeadTimeExtraDays: 2,
      subtotal: '2055.00',
      total: '2250.00',
    });
    expect(await quoteRow(add.quoteId)).toMatchObject({
      serviceTier: 'full_service',
      installationCostCents: 19_500,
      total: '2250.00',
    });
    // Cambiar la cantidad recalcula el servicio: $150 + $15 × 24 = $510.
    await maria().cart.updateQuantity({ lineId: add.lineId, quantity: 24 });
    s = await section(add.quoteId);
    expect(s.serviceCost).toBe('510.00');
    expect(s.total).toBe('16950.00');
    await maria().cart.setServiceTier({ quoteId: add.quoteId, serviceTier: 'white_glove' });
    expect(await section(add.quoteId)).toMatchObject({ serviceCost: '900.00', total: '17340.00' });
    await maria().cart.setServiceTier({ quoteId: add.quoteId, serviceTier: 'dropoff' });
    expect(await section(add.quoteId)).toMatchObject({ serviceCost: '0.00', total: '16440.00' });
  });

  it('el fabricante edita sus tarifas y el carrito del diseñador las refleja', async () => {
    const add = await addAria(2);
    const ops = h.caller(h.tokenFor(SEED_EMAILS.manufacturer));
    await ops.servicePricing.update({
      tiers: [
        {
          tier: 'full_service',
          baseFeeCents: 20_000,
          perItemFeeCents: 0,
          leadTimeExtraDays: 3,
          active: true,
        },
      ],
    });
    expect((await ops.servicePricing.get()).tiers[1]).toMatchObject({
      tier: 'full_service',
      configured: true,
      baseFeeCents: 20_000,
      perItemFeeCents: 0,
      leadTimeExtraDays: 3,
    });
    await maria().cart.setServiceTier({ quoteId: add.quoteId, serviceTier: 'full_service' });
    expect(await section(add.quoteId)).toMatchObject({ serviceCost: '200.00', total: '1570.00' });
    const audit = await h.services.db
      .select({ metadata: schema.auditLog.metadataJson })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, 'tenant.service_pricing_updated'));
    expect(audit).toHaveLength(1);
    // El dealer no administra las tarifas del fabricante; un diseñador tampoco.
    const dealer = h.caller(h.tokenFor(SEED_EMAILS.dealer));
    await expectTRPCError(dealer.servicePricing.get(), 'FORBIDDEN');
    await expectTRPCError(maria().servicePricing.get(), 'FORBIDDEN');
    // drop-off nunca cobra (validación) y no se repiten tiers.
    await expectTRPCError(
      ops.servicePricing.update({
        tiers: [
          {
            tier: 'dropoff',
            baseFeeCents: 100,
            perItemFeeCents: 0,
            leadTimeExtraDays: 0,
            active: true,
          },
        ],
      }),
      'BAD_REQUEST',
    );
  });

  it('sin tarifa ("Consultar con el dealer"): tier deshabilitado, no se puede elegir ni enviar', async () => {
    const add = await addAria(2);
    // El fabricante desactiva white glove y borra full service: quedan sin tarifa.
    await h.t.db.execute(
      sql`delete from tenant_service_pricing where tenant_id = ${NB} and tier = 'full_service'`,
    );
    await h.t.db.execute(
      sql`update tenant_service_pricing set active = false where tenant_id = ${NB} and tier = 'white_glove'`,
    );
    const s = await section(add.quoteId);
    expect(s.serviceOptions.map((o) => [o.tier, o.available, o.cost])).toEqual([
      ['dropoff', true, '0.00'],
      ['full_service', false, null],
      ['white_glove', false, null],
    ]);
    await expectTRPCError(
      maria().cart.setServiceTier({ quoteId: add.quoteId, serviceTier: 'white_glove' }),
      'BAD_REQUEST',
      'SERVICE_TIER_UNAVAILABLE',
    );
    // Un borrador que YA tenía el tier (tarifa retirada después) queda bloqueado al enviar.
    await h.t.db.execute(
      sql`update quotes set service_tier = 'white_glove' where id = ${add.quoteId}`,
    );
    const blocked = await section(add.quoteId);
    expect(blocked.quoteIssues).toContain('SERVICE_TIER_UNAVAILABLE');
    expect(blocked).toMatchObject({ canSubmit: false, serviceCost: '0.00', total: '1370.00' });
    await expectTRPCError(
      maria().quotes.submitFormal({ quoteId: add.quoteId, contact, expectedTotal: '1370.00' }),
      'PRECONDITION_FAILED',
      'QUOTE_BLOCKED',
    );
  });
});

describe('checkout', () => {
  it('camino A sin dealer: submitted al fabricante, con audit y contacto guardado', async () => {
    const add = await addAria(2);
    await maria().cart.setServiceTier({ quoteId: add.quoteId, serviceTier: 'full_service' });
    const res = await maria().quotes.submitFormal({
      quoteId: add.quoteId,
      contact,
      expectedTotal: '1550.00',
    });
    expect(res).toMatchObject({
      status: 'submitted',
      orderType: 'quote',
      routedTo: 'manufacturer',
      dealerId: null,
      total: '1550.00',
    });
    const q = await quoteRow(add.quoteId);
    expect(q).toMatchObject({
      status: 'submitted',
      orderType: 'quote',
      dealerId: null,
      serviceTier: 'full_service',
      installationCostCents: 18_000,
    });
    expect((q?.payloadJson as { checkout: { contact: unknown } }).checkout.contact).toEqual(
      contact,
    );
    const audit = await auditFor(add.quoteId);
    expect(audit.map((a) => a.action).sort()).toEqual([
      'quote.email_sent',
      'quote.formal_submitted',
      'quote.notification_sent',
    ]);
    expect(audit.find((a) => a.action === 'quote.formal_submitted')).toMatchObject({
      metadata: { routedTo: 'manufacturer', serviceTier: 'full_service', total: '1550.00' },
    });
    // Sin datos personales en el audit.
    expect(JSON.stringify(audit.map((a) => a.metadata))).not.toContain('studio-lumen');
    // Resumen post-checkout, desde snapshots.
    const receipt = await maria().quotes.receipt({ quoteId: add.quoteId });
    expect(receipt).toMatchObject({
      orderType: 'quote',
      routedTo: 'manufacturer',
      serviceTier: 'full_service',
      installationCost: '180.00',
      total: '1550.00',
    });
    await expectTRPCError(
      maria().quotes.submitFormal({ quoteId: add.quoteId, contact, expectedTotal: '1550.00' }),
      'CONFLICT',
      'QUOTE_NOT_DRAFT',
    );
  });

  it('camino A con dealer: dealer_id = vínculo aprobado (el más antiguo, o el elegido)', async () => {
    await linkDealer(SEED_IDS.dealer, new Date('2026-02-01T12:00:00Z'));
    const add = await addAria(1);
    expect((await section(add.quoteId)).routing).toMatchObject({
      kind: 'dealer',
      recipientName: 'Atlas Office Dealers (demo)',
      defaultDealerId: SEED_IDS.dealer,
    });
    await expectTRPCError(
      maria().quotes.submitFormal({
        quoteId: add.quoteId,
        contact,
        expectedTotal: '685.00',
        dealerId: NB,
      }),
      'BAD_REQUEST',
      'QUOTE_DEALER_NOT_LINKED',
    );
    const res = await maria().quotes.submitFormal({
      quoteId: add.quoteId,
      contact,
      expectedTotal: '685.00',
    });
    expect(res).toMatchObject({ routedTo: 'dealer', dealerId: SEED_IDS.dealer });
    expect((await quoteRow(add.quoteId))?.dealerId).toBe(SEED_IDS.dealer);
    expect(
      (await auditFor(add.quoteId)).find((a) => a.action === 'quote.formal_submitted')?.metadata,
    ).toMatchObject({
      routedTo: 'dealer',
      dealerId: SEED_IDS.dealer,
    });
  });

  it('un vínculo pendiente con un dealer no enruta', async () => {
    await linkDealer(SEED_IDS.dealer, new Date(), 'pending');
    const add = await addAria(1);
    expect((await section(add.quoteId)).routing.kind).toBe('manufacturer');
  });

  it('precio cambiado entre la vista y el envío → TOTAL_CHANGED; con el total nuevo, OK', async () => {
    const add = await addAria(1);
    await h.services.db
      .update(schema.products)
      .set({ basePrice: '700.00' })
      .where(eq(schema.products.id, ARIA));
    await expectTRPCError(
      maria().quotes.submitFormal({ quoteId: add.quoteId, contact, expectedTotal: '685.00' }),
      'CONFLICT',
      'QUOTE_TOTAL_CHANGED',
    );
    expect((await section(add.quoteId)).total).toBe('700.00');
    await maria().quotes.submitFormal({ quoteId: add.quoteId, contact, expectedTotal: '700.00' });
    const [line] = await h.services.db
      .select({ unitPrice: schema.quoteItems.unitPrice })
      .from(schema.quoteItems)
      .where(eq(schema.quoteItems.id, add.lineId));
    expect(line?.unitPrice).toBe('700.00');
  });

  it('"Comprar ahora" solo si TODOS los ítems tienen compra directa; el servidor lo revalida', async () => {
    const add = await addAria(1);
    await insertLine(add.quoteId, {
      productId: LEDGER,
      variantId: SEED_IDS.variant(7, 1),
      name: 'Ledger Credenza',
      quantity: 1,
      unitPrice: '1280.00',
    });
    expect((await section(add.quoteId)).directPurchase).toEqual({ eligible: true, reasons: [] });
    // Summit (sin compra directa) con su primera variante.
    await insertLine(add.quoteId, {
      productId: SUMMIT,
      variantId: SEED_IDS.variant(2, 1),
      name: 'Summit Executive Chair',
      quantity: 1,
      unitPrice: '1450.00',
    });
    const s = await section(add.quoteId);
    expect(s.canSubmit).toBe(true);
    expect(s.directPurchase).toEqual({ eligible: false, reasons: ['NOT_ALL_DIRECT'] });
    await expectTRPCError(
      maria().quotes.purchase({
        quoteId: add.quoteId,
        contact,
        expectedTotal: s.total,
        payment: { method: 'simulated', token: 'sim_approved' },
      }),
      'PRECONDITION_FAILED',
      'QUOTE_NOT_DIRECT_PURCHASE',
    );
    expect((await quoteRow(add.quoteId))?.status).toBe('draft');
  });

  it('camino B: pago simulado → ordered/direct_purchase; rechazo no cambia nada', async () => {
    const add = await addAria(2);
    await expectTRPCError(
      maria().quotes.purchase({
        quoteId: add.quoteId,
        contact,
        expectedTotal: '1370.00',
        payment: { method: 'simulated', token: 'sim_declined' },
      }),
      'PAYMENT_REQUIRED',
      'PAYMENT_DECLINED',
    );
    expect((await quoteRow(add.quoteId))?.status).toBe('draft');
    expect((await auditFor(add.quoteId)).map((a) => a.action)).toEqual(['quote.payment_declined']);

    const res = await maria().quotes.purchase({
      quoteId: add.quoteId,
      contact,
      expectedTotal: '1370.00',
      payment: { method: 'simulated', token: 'sim_approved' },
    });
    expect(res).toMatchObject({
      status: 'ordered',
      orderType: 'direct_purchase',
      total: '1370.00',
    });
    expect(res.paymentReference).toMatch(/^SIM-/);
    const q = await quoteRow(add.quoteId);
    expect(q).toMatchObject({ status: 'ordered', orderType: 'direct_purchase' });
    expect((q?.payloadJson as { payment: { amountCents: number } }).payment.amountCents).toBe(
      137_000,
    );
    expect((await auditFor(add.quoteId)).map((a) => a.action).sort()).toEqual([
      'quote.direct_purchased',
      'quote.payment_declined',
    ]);
    expect((await maria().quotes.receipt({ quoteId: add.quoteId })).paymentReference).toBe(
      res.paymentReference,
    );
  });

  it('sin pasarela configurada no hay compra directa', async () => {
    const add = await addAria(1);
    h.services.payments = null;
    const s = await section(add.quoteId);
    expect(s.directPurchase.reasons).toEqual(['PAYMENTS_UNAVAILABLE']);
    await expectTRPCError(
      maria().quotes.purchase({
        quoteId: add.quoteId,
        contact,
        expectedTotal: '685.00',
        payment: { method: 'simulated', token: 'sim_approved' },
      }),
      'PRECONDITION_FAILED',
      'PAYMENTS_UNAVAILABLE',
    );
  });
});

describe('fabricante sin vínculo y snapshots', () => {
  beforeEach(async () => {
    await seedFinderMatchDemo(h.services.db);
    await seedConfiguratorDemo(h.services.db);
  });

  it('sin vínculo: precios en banda, "vínculo requerido" y envío prohibido', async () => {
    const add = await maria().productSheet.addToQuote({
      productId: CONFIG_DEMO_PRODUCT_ID,
      quantity: 1,
      configuration: {
        selection: {
          upholstery: 'mesh',
          frameColor: 'black',
          height: 'standard',
          arms: '4d',
          casters: 'yes',
        },
      },
    });
    const s = await section(add.quoteId);
    expect(s.priceVisibility).toBe('from');
    expect(s.quoteIssues).toContain('LINK_REQUIRED');
    expect(s.canSubmit).toBe(false);
    expect(JSON.stringify(s)).not.toContain('540.00');
    expect(s.lines[0]?.unitPrice).toBe('500.00');
    // Todo se deriva del precio bandado (cambiar la cantidad no revela el exacto) y suma.
    await maria().cart.updateQuantity({ lineId: add.lineId, quantity: 9_999 });
    // Ese fabricante no tenía tarifas: con las de referencia, full service se suma en banda.
    await h.services.db.insert(schema.tenantServicePricing).values({
      tenantId: MATCH_DEMO_TENANT_ID,
      tier: 'full_service',
      baseFeeCents: 15_000,
      perItemFeeCents: 1_500,
      leadTimeExtraDays: 2,
    });
    await maria().cart.setServiceTier({ quoteId: add.quoteId, serviceTier: 'full_service' });
    const big = await section(add.quoteId);
    expect(big.lines[0]).toMatchObject({ unitPrice: '500.00', lineTotal: '4999500.00' });
    expect(big.subtotal).toBe('4999500.00');
    expect(big.serviceCost).toBe('150135.00');
    expect(big.total).toBe('5149635.00');
    expect(s.lines[0]?.variantId).toBe(configDemoVariantId(1));
    await expectTRPCError(
      maria().quotes.submitFormal({ quoteId: add.quoteId, contact, expectedTotal: '540.00' }),
      'FORBIDDEN',
      'QUOTE_LINK_REQUIRED',
    );
  });

  it('un borrador cancelado (consolidado por 0018) no tiene resumen', async () => {
    const add = await addAria(1);
    await h.services.db
      .update(schema.quotes)
      .set({ status: 'cancelled' })
      .where(eq(schema.quotes.id, add.quoteId));
    await expectTRPCError(maria().quotes.receipt({ quoteId: add.quoteId }), 'NOT_FOUND');
  });

  it('resumen sin snapshot de checkout: el dealer_id de la fila manda', async () => {
    const add = await addAria(1);
    await h.services.db
      .update(schema.quotes)
      .set({ status: 'submitted', dealerId: SEED_IDS.dealer, payloadJson: {} })
      .where(eq(schema.quotes.id, add.quoteId));
    const r = await maria().quotes.receipt({ quoteId: add.quoteId });
    expect(r.routedTo).toBe('dealer');
    expect(r.recipientName).toMatch(/Atlas/);
  });

  it('el resumen se lee de los snapshots aunque el producto se borre', async () => {
    const add = await addAria(1);
    await maria().quotes.submitFormal({ quoteId: add.quoteId, contact, expectedTotal: '685.00' });
    await h.services.db
      .update(schema.products)
      .set({ deletedAt: new Date(), name: 'Renombrado' })
      .where(eq(schema.products.id, ARIA));
    const receipt = await maria().quotes.receipt({ quoteId: add.quoteId });
    expect(receipt.lines[0]).toMatchObject({
      productName: 'Aria Task Chair',
      variantName: 'frame: black · upholstery: mesh',
      quantity: 1,
      unitPrice: '685.00',
    });
    const draft = await addAria(1).catch(() => null);
    expect(draft).toBeNull(); // producto borrado: ya no se puede agregar
    await expectTRPCError(
      h.caller(h.tokenFor(SEED_EMAILS.dealer)).quotes.receipt({ quoteId: add.quoteId }),
      'FORBIDDEN',
    );
  });
});
