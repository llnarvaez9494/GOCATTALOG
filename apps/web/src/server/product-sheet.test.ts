import { and, eq, schema } from '@gocattalog/db';
import { SEED_IDS } from '@gocattalog/db/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AUDIT_ACTIONS } from './audit';
import {
  createHarness,
  expectTRPCError,
  RIVAL,
  SEED_EMAILS,
  type Harness,
} from './testing/harness';

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(async () => {
  await h.close();
});

const as = (email: string) => h.caller(h.tokenFor(email));
const maria = () => as(SEED_EMAILS.designer);
const ARIA = SEED_IDS.product(1); // 685,00 · direct_purchase_enabled · variantes +0/+45/+90
/** Configuración base de Aria: malla negra (sin grado de tela). */
const ARIA_BASE = { selection: { upholstery: 'mesh', frameColor: 'black', 'x:grade': '' } };
const SUMMIT = SEED_IDS.product(2); // 1.450,00 · sin compra directa · sin diseñador ni vigencia

async function unlinkedDesigner() {
  const email = 'nuevo@studio.example.com';
  await h.caller(null).auth.signUp({ email, password: 'Clave-larga-123' });
  h.auth.verify(email);
  return as(email);
}

describe('productSheet.get', () => {
  it('diseñador con vínculo aprobado: precio "desde" exacto, vigencia y plazo', async () => {
    const sheet = await maria().productSheet.get({ productId: ARIA });
    expect(sheet.price).toEqual({
      visibility: 'exact',
      from: '685.00',
      currency: 'USD',
      validUntil: '2027-03-31',
      enterpriseThreshold: 10,
    });
    expect(sheet.leadTime).toEqual({
      minWeeks: 2,
      maxWeeks: 3,
      updatedAt: '2026-12-01T12:00:00.000Z',
    });
    expect(sheet.designerName).toBe('Studio Hale');
    expect(sheet.manufacturer).toBeTruthy();
    expect(sheet.directPurchaseEnabled).toBe(true);
    expect(sheet.canSubmitFormalQuote).toBe(true);
    expect(sheet.availability).toEqual({ status: 'in_stock', quickship: true, quickshipDays: 10 });
    expect(sheet.baaTaa).toBe(true);
    expect(sheet.certifications.map((c) => [c.badge, c.status])).toEqual(
      expect.arrayContaining([
        ['bifma', 'certified'],
        ['greenguard', 'certified'],
        ['level', 'pending'],
      ]),
    );
    expect(sheet.specs.dimensions).toEqual({
      widthIn: 27,
      depthIn: 26,
      heightIn: { min: 38, max: 43 },
      seatHeightIn: { min: 16, max: 21 },
    });
    expect(sheet.tearSheetUrl).toMatch(/tear_sheet/);
  });

  it('el "desde" es el mínimo de base y variantes DISPONIBLES', async () => {
    await h.services.db
      .update(schema.productVariants)
      .set({ priceDelta: '-35.50' })
      .where(eq(schema.productVariants.productId, ARIA));
    expect((await maria().productSheet.get({ productId: ARIA })).price.from).toBe('649.50');
    await h.services.db
      .update(schema.productVariants)
      .set({ available: false })
      .where(eq(schema.productVariants.productId, ARIA));
    expect((await maria().productSheet.get({ productId: ARIA })).price.from).toBe('685.00');
  });

  it('diseñador sin vínculo: "desde" en banda hacia abajo (685 → 650), sin cotización formal', async () => {
    const sheet = await (await unlinkedDesigner()).productSheet.get({ productId: ARIA });
    expect(sheet.price).toMatchObject({ visibility: 'from', from: '650.00' });
    expect(sheet.canSubmitFormalQuote).toBe(false);
  });

  it('campos faltantes salen como pendientes; sin compra directa en Summit', async () => {
    const sheet = await maria().productSheet.get({ productId: SUMMIT });
    expect(sheet.directPurchaseEnabled).toBe(false);
    expect(sheet.pending).toEqual(
      expect.arrayContaining(['designer_name', 'description', 'price_valid_until']),
    );
    expect(sheet.leadTime).toMatchObject({ minWeeks: 6, maxWeeks: 8 });
    const aria = await maria().productSheet.get({ productId: ARIA });
    expect(aria.pending).not.toContain('designer_name');
    expect(aria.downloads.find((d) => d.type === 'revit')).toMatchObject({
      url: null,
      requestField: 'revit',
      group: 'technical',
    });
  });

  it('fabricante de otro tenant → NOT_FOUND; producto en borrador → NOT_FOUND', async () => {
    await expectTRPCError(as(RIVAL.email).productSheet.get({ productId: ARIA }), 'NOT_FOUND');
    await h.services.db
      .update(schema.products)
      .set({ status: 'draft' })
      .where(eq(schema.products.id, SUMMIT));
    await expectTRPCError(maria().productSheet.get({ productId: SUMMIT }), 'NOT_FOUND');
  });
});

describe('productSheet.requestField', () => {
  it('registra la demanda en audit_log una sola vez por campo', async () => {
    const first = await maria().productSheet.requestField({
      productId: SUMMIT,
      field: 'designer_name',
    });
    expect(first.alreadyRequested).toBe(false);
    const again = await maria().productSheet.requestField({
      productId: SUMMIT,
      field: 'designer_name',
    });
    expect(again.alreadyRequested).toBe(true);
    const rows = await h.services.db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.action, AUDIT_ACTIONS.CATALOG_FIELD_REQUESTED),
          eq(schema.auditLog.targetId, SUMMIT),
        ),
      );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.metadataJson).toMatchObject({ field: 'designer_name', sku: 'NB-EX-200' });
    expect((await maria().productSheet.get({ productId: SUMMIT })).requested).toEqual([
      'designer_name',
    ]);
  });

  it('solo diseñadores; campo desconocido → BAD_REQUEST', async () => {
    await expectTRPCError(
      as(SEED_EMAILS.manufacturer).productSheet.requestField({
        productId: SUMMIT,
        field: 'description',
      }),
      'FORBIDDEN',
    );
    await expectTRPCError(
      // @ts-expect-error campo fuera del enum
      maria().productSheet.requestField({ productId: SUMMIT, field: 'secret' }),
      'BAD_REQUEST',
    );
  });
});

describe('productSheet.addToQuote', () => {
  it('crea la cotización borrador, suma cantidades y calcula el total en el servidor', async () => {
    const a = await maria().productSheet.addToQuote({
      productId: ARIA,
      quantity: 4,
      configuration: ARIA_BASE,
    });
    expect(a).toMatchObject({ itemCount: 1, productQuantity: 4 });
    const b = await maria().productSheet.addToQuote({
      productId: ARIA,
      quantity: 2,
      configuration: ARIA_BASE,
    });
    expect(b).toMatchObject({ quoteId: a.quoteId, itemCount: 1, productQuantity: 6 });
    const [quote] = await h.services.db
      .select()
      .from(schema.quotes)
      .where(eq(schema.quotes.id, a.quoteId));
    expect(quote).toMatchObject({ status: 'draft', total: '4110.00' }); // 6 × 685
  });

  it('cantidad inválida → BAD_REQUEST', async () => {
    await expectTRPCError(
      maria().productSheet.addToQuote({ productId: ARIA, quantity: 0 }),
      'BAD_REQUEST',
    );
  });
});
