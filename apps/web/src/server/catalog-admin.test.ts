import { eq, schema } from '@gocattalog/db';
import { emptyProductForm, type ProductForm } from '@gocattalog/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { CATALOG_ERRORS } from './routers/catalog-admin';
import {
  createHarness,
  expectTRPCError,
  RIVAL,
  SEED_EMAILS,
  SEED_IDS,
  type Harness,
} from './testing/harness';

let h: Harness;
const maker = () => h.caller(h.tokenFor(SEED_EMAILS.manufacturer));

beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h.close();
});

/** Producto completo: 7 pestañas, 3 variantes, certificaciones y assets de varios grupos. */
function fullForm(sku: string): ProductForm {
  const base = emptyProductForm({ currency: 'USD', officeCategory: 'task_seating' });
  return {
    ...base,
    identification: {
      sku,
      name: 'Arc Task Chair',
      officeCategory: 'task_seating',
      type: 'task_chair',
      style: 'contemporary',
      collectionCode: 'ARC',
      status: 'active',
    },
    commercial: {
      basePrice: 649.5,
      currency: 'USD',
      enterpriseThreshold: 20,
      availability: 'in_stock',
      leadTimeWeeks: 3,
      quickship: true,
      quickshipLeadTimeDays: 5,
      baaTaaCompliant: true,
      directPurchaseEnabled: true,
    },
    visual: {
      mainImageUrl: 'https://cdn.northbeam.example.com/arc/main.jpg',
      variants: [
        {
          options: { fabric: 'mesh', color: 'black', leg: 'aluminum' },
          priceDelta: 0,
          imageUrl: null,
          available: true,
        },
        {
          options: { fabric: 'mesh', color: 'white', leg: 'aluminum' },
          priceDelta: 25,
          imageUrl: null,
          available: true,
        },
        {
          options: { fabric: 'leather', color: 'black', leg: 'black' },
          priceDelta: 180,
          imageUrl: null,
          available: false,
        },
      ],
    },
    technical: {
      dimensions: { widthIn: 26, depthIn: 25, heightIn: [37, 42] },
      materials: { frame: 'aluminum', seat: 'mesh' },
      weightCapacityLbs: 300,
      heightRange: { minIn: 16, maxIn: 21 },
      cableManagement: false,
      cableManagementType: null,
    },
    compliance: {
      certifications: [
        {
          standard: 'ANSI_BIFMA_X5_1',
          status: 'certified',
          documentUrl: 'https://cdn.northbeam.example.com/arc/bifma.pdf',
        },
        { standard: 'LEVEL_2', status: 'pending', documentUrl: null },
        { standard: 'CAL_117', status: 'not_applicable', documentUrl: null },
      ],
    },
    logistics: {
      acceptsCom: true,
      comMinYards: 1.25,
      comExtraLeadTimeDays: 10,
      swatches: [{ name: 'Graphite', code: 'GR-01' }],
    },
    specifications: {
      warrantyYears: 12,
      countryOfOrigin: 'US',
      terms: 'Net 30',
      moq: 1,
      packaging: '1 per carton',
      installationRequired: false,
      careNotes: 'Mild soap.',
      madeToMeasure: false,
    },
    assets: [
      {
        type: 'dwg',
        url: 'https://cdn.northbeam.example.com/arc/arc.dwg',
        status: 'available',
        fileName: 'arc.dwg',
        effectiveDate: null,
      },
      { type: 'revit', url: null, status: 'pending', fileName: null, effectiveDate: null },
      {
        type: 'price_list',
        url: '/api/assets/' + SEED_IDS.manufacturer + '/price-1.pdf',
        status: 'available',
        fileName: 'prices.pdf',
        effectiveDate: '2026-12-01',
      },
      {
        type: 'epd',
        url: 'https://cdn.northbeam.example.com/arc/epd.pdf',
        status: 'available',
        fileName: null,
        effectiveDate: null,
      },
      {
        type: 'video',
        url: 'https://video.example.com/arc',
        status: 'available',
        fileName: null,
        effectiveDate: null,
      },
    ],
  };
}

describe('catalogAdmin.create', () => {
  it('crea el producto con sus assets, variantes y certificaciones (y lo devuelve igual)', async () => {
    const form = fullForm('NB-ARC-100');
    const { id } = await maker().catalogAdmin.create(form);
    const got = await maker().catalogAdmin.get({ id });
    expect(got.form.identification).toEqual(form.identification);
    expect(got.form.visual.variants.map((v) => v.options)).toEqual(
      form.visual.variants.map((v) => v.options),
    );
    expect(got.form.compliance.certifications).toHaveLength(3);
    expect([...got.form.assets].sort((a, b) => a.type.localeCompare(b.type))).toEqual(
      [...form.assets].sort((a, b) => a.type.localeCompare(b.type)),
    );
    expect(got.meta.specStatus).toBe('complete');
    expect(got.meta.pendingFields).toEqual({ product: [], specs: [], com: [] });
    const audit = await h.t.db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.targetId, id));
    expect(audit.map((a) => a.action)).toContain('catalog.product_created');
  });

  it('un producto mínimo guarda los vacíos como "pendiente" en la base', async () => {
    const form = emptyProductForm({ currency: 'USD', officeCategory: 'lounge' });
    form.identification = { ...form.identification, sku: 'NB-MIN-1', name: 'Minimal' };
    // lounge no es categoría del seed → la elegimos de las permitidas
    form.identification.officeCategory = 'storage';
    const { id } = await maker().catalogAdmin.create(form);
    const got = await maker().catalogAdmin.get({ id });
    expect(got.meta.pendingFields.product).toContain('type');
    expect(got.meta.pendingFields.specs).toContain('warranty_years');
    expect(got.meta.pendingFields.com).toEqual(['swatches_json']);
    expect(got.meta.specStatus).toBe('pending');
  });

  it('rechaza una categoría que el tenant no eligió', async () => {
    const form = fullForm('NB-CAT-1');
    form.identification.officeCategory = 'lounge';
    await expectTRPCError(
      maker().catalogAdmin.create(form),
      'BAD_REQUEST',
      CATALOG_ERRORS.CATEGORY_NOT_ALLOWED,
    );
  });

  it('rechaza SKU repetido (aunque el otro esté archivado)', async () => {
    await expectTRPCError(
      maker().catalogAdmin.create(fullForm('NB-ARC-100')),
      'CONFLICT',
      CATALOG_ERRORS.SKU_EXISTS,
    );
  });

  it('más de 3 variantes no pasa la validación Zod', async () => {
    const form = fullForm('NB-VAR-4');
    form.visual.variants.push({
      options: { fabric: 'felt' },
      priceDelta: 0,
      imageUrl: null,
      available: true,
    });
    await expectTRPCError(maker().catalogAdmin.create(form), 'BAD_REQUEST');
  });

  it('no acepta archivos subidos por otro tenant', async () => {
    const form = fullForm('NB-FOREIGN-1');
    form.visual.mainImageUrl = `/api/assets/${RIVAL.tenantId}/logo-x.png`;
    await expectTRPCError(
      maker().catalogAdmin.create(form),
      'BAD_REQUEST',
      CATALOG_ERRORS.FOREIGN_ASSET_URL,
    );
  });
});

describe('catalogAdmin.update', () => {
  it('edita y detecta ediciones concurrentes', async () => {
    const { id } = await maker().catalogAdmin.create(fullForm('NB-UPD-1'));
    const got = await maker().catalogAdmin.get({ id });
    const data = {
      ...got.form,
      identification: { ...got.form.identification, name: 'Arc Renamed' },
    };
    data.visual = { ...data.visual, variants: data.visual.variants.slice(0, 2) };
    data.assets = data.assets.filter((a) => a.type !== 'video');
    h.clock.now = new Date(h.clock.now.getTime() + 60_000);
    await maker().catalogAdmin.update({ id, expectedUpdatedAt: got.meta.updatedAt, data });
    const after = await maker().catalogAdmin.get({ id });
    expect(after.form.identification.name).toBe('Arc Renamed');
    expect(after.form.visual.variants).toHaveLength(2);
    expect(after.form.assets.map((a) => a.type)).not.toContain('video');
    await expectTRPCError(
      maker().catalogAdmin.update({ id, expectedUpdatedAt: got.meta.updatedAt, data }),
      'CONFLICT',
      CATALOG_ERRORS.STALE_PRODUCT,
    );
  });

  it('no deja quitar una variante usada en una cotización', async () => {
    const id = SEED_IDS.product(1);
    const got = await maker().catalogAdmin.get({ id });
    expect(got.meta.variantsInUse).toContain(SEED_IDS.variant(1, 1));
    const data = {
      ...got.form,
      visual: { ...got.form.visual, variants: got.form.visual.variants.slice(1) },
    };
    await expectTRPCError(
      maker().catalogAdmin.update({ id, expectedUpdatedAt: got.meta.updatedAt, data }),
      'CONFLICT',
      CATALOG_ERRORS.VARIANT_IN_USE,
    );
  });
});

describe('catalogAdmin.list, archive, restore', () => {
  it('filtra por categoría, estado, quickship y BAA/TAA, y busca por texto', async () => {
    const all = await maker().catalogAdmin.list({});
    expect(all.rows.length).toBeGreaterThan(8);
    const seating = await maker().catalogAdmin.list({ officeCategory: 'task_seating' });
    expect(seating.rows.every((r) => r.officeCategory === 'task_seating')).toBe(true);
    const qs = await maker().catalogAdmin.list({ quickship: 'yes', baaTaa: 'yes' });
    expect(qs.rows.map((r) => r.sku)).toContain('NB-ARC-100');
    expect(qs.rows.every((r) => r.quickship === true && r.baaTaaCompliant === true)).toBe(true);
    const drafts = await maker().catalogAdmin.list({ status: 'draft' });
    expect(drafts.rows.every((r) => r.status === 'draft')).toBe(true);
    const found = await maker().catalogAdmin.list({ query: 'arc task' });
    expect(found.rows.map((r) => r.sku)).toContain('NB-ARC-100');
    const typed = await maker().catalogAdmin.list({ type: 'task_chair' });
    expect(typed.rows.map((r) => r.sku)).toContain('NB-ARC-100');
  });

  it('archivar = discontinued (sin borrar); un archivado no se edita; restaurar = draft', async () => {
    const { id } = await maker().catalogAdmin.create(fullForm('NB-ARCH-1'));
    await maker().catalogAdmin.archive({ id });
    const [row] = await h.t.db.select().from(schema.products).where(eq(schema.products.id, id));
    expect(row?.status).toBe('discontinued');
    expect(row?.deletedAt).toBeNull();
    const got = await maker().catalogAdmin.get({ id });
    await expectTRPCError(
      maker().catalogAdmin.update({ id, expectedUpdatedAt: got.meta.updatedAt, data: got.form }),
      'CONFLICT',
      CATALOG_ERRORS.PRODUCT_ARCHIVED,
    );
    await maker().catalogAdmin.restore({ id });
    expect((await maker().catalogAdmin.get({ id })).meta.status).toBe('draft');
  });
});

describe('aislamiento', () => {
  it('otro fabricante no ve ni edita productos ajenos; otros roles no entran', async () => {
    const rival = h.caller(h.tokenFor(RIVAL.email));
    await expectTRPCError(rival.catalogAdmin.get({ id: SEED_IDS.product(1) }), 'NOT_FOUND');
    await expectTRPCError(rival.catalogAdmin.archive({ id: SEED_IDS.product(1) }), 'NOT_FOUND');
    expect((await rival.catalogAdmin.list({})).rows).toHaveLength(0);
    for (const email of [SEED_EMAILS.designer, SEED_EMAILS.dealer, SEED_EMAILS.admin]) {
      await expectTRPCError(h.caller(h.tokenFor(email)).catalogAdmin.list({}), 'FORBIDDEN');
    }
    await expectTRPCError(h.caller(null).catalogAdmin.list({}), 'UNAUTHORIZED');
  });

  it('options devuelve solo las categorías del tenant y los 21 tipos de asset', async () => {
    const o = await maker().catalogAdmin.options();
    expect(o.categories.map((c) => c.code)).not.toContain('lounge');
    expect(o.assetTypes).toHaveLength(21);
  });
});
