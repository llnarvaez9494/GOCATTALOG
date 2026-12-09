import { describe, expect, it } from 'vitest';

import {
  ASSET_TYPE_CODES,
  assetSlots,
  assetSlotSchema,
  commercialTabSchema,
  complianceTabSchema,
  deriveSpecStatus,
  emptyProductForm,
  identificationTabSchema,
  PENDABLE_FIELD_PATHS,
  pendingPaths,
  productFormSchema,
  tabOfErrorPath,
  visualTabSchema,
  type ProductForm,
} from './catalog';

const base = (): ProductForm => ({
  ...emptyProductForm({ currency: 'USD', officeCategory: 'lounge' }),
  identification: {
    sku: 'FM-LNG-1',
    name: 'Harbor Lounge',
    officeCategory: 'lounge',
    type: null,
    style: null,
    collectionCode: null,
    status: 'draft',
  },
});

const variant = (options: Record<string, string>) => ({
  options,
  priceDelta: 0,
  imageUrl: null,
  available: true,
});

describe('esquemas del formulario de producto', () => {
  it('el formulario vacío con identificación es válido (todo lo demás queda pendiente)', () => {
    expect(productFormSchema.safeParse(base()).success).toBe(true);
  });

  it("'' se guarda como null (= pendiente), no como texto vacío", () => {
    const parsed = identificationTabSchema.parse({ ...base().identification, type: '  ' });
    expect(parsed.type).toBeNull();
  });

  it('máximo 3 variantes, con 1 a 3 opciones y sin combinaciones repetidas', () => {
    const three = [variant({ fabric: 'a' }), variant({ fabric: 'b' }), variant({ fabric: 'c' })];
    expect(visualTabSchema.safeParse({ mainImageUrl: null, variants: three }).success).toBe(true);
    expect(
      visualTabSchema.safeParse({
        mainImageUrl: null,
        variants: [...three, variant({ fabric: 'd' })],
      }).success,
    ).toBe(false);
    expect(
      visualTabSchema.safeParse({
        mainImageUrl: null,
        variants: [variant({ fabric: 'a', color: 'b', leg: 'c', arm: 'd' })],
      }).success,
    ).toBe(false);
    expect(
      visualTabSchema.safeParse({
        mainImageUrl: null,
        variants: [variant({ fabric: 'a', color: 'b' }), variant({ color: 'b', fabric: 'a' })],
      }).success,
    ).toBe(false);
  });

  it('quickship exige días; sin quickship no hay días', () => {
    const c = base().commercial;
    expect(commercialTabSchema.safeParse({ ...c, quickship: true }).success).toBe(false);
    expect(
      commercialTabSchema.safeParse({ ...c, quickship: true, quickshipLeadTimeDays: 5 }).success,
    ).toBe(true);
    expect(
      commercialTabSchema.safeParse({ ...c, quickship: false, quickshipLeadTimeDays: 5 }).success,
    ).toBe(false);
  });

  it('una certificación "certified" exige documento', () => {
    expect(
      complianceTabSchema.safeParse({
        certifications: [{ standard: 'BAA', status: 'certified', documentUrl: null }],
      }).success,
    ).toBe(false);
    expect(
      complianceTabSchema.safeParse({
        certifications: [
          { standard: 'BAA', status: 'certified', documentUrl: 'https://x.example.com/baa.pdf' },
          { standard: 'TAA', status: 'pending', documentUrl: null },
        ],
      }).success,
    ).toBe(true);
  });

  it('assets: disponible exige archivo; price list exige vigencia; video solo enlace https', () => {
    const slot = { url: null, status: 'pending', fileName: null, effectiveDate: null } as const;
    expect(assetSlotSchema.safeParse({ ...slot, type: 'revit' }).success).toBe(true);
    expect(assetSlotSchema.safeParse({ ...slot, type: 'revit', status: 'available' }).success).toBe(
      false,
    );
    const pl = {
      ...slot,
      type: 'price_list',
      status: 'available',
      url: 'https://x.example.com/p.pdf',
    };
    expect(assetSlotSchema.safeParse(pl).success).toBe(false);
    expect(assetSlotSchema.safeParse({ ...pl, effectiveDate: '2026-12-01' }).success).toBe(true);
    expect(
      assetSlotSchema.safeParse({ ...slot, type: 'tear_sheet', effectiveDate: '2026-12-01' })
        .success,
    ).toBe(false);
    expect(
      assetSlotSchema.safeParse({ ...slot, type: 'video', url: '/api/assets/t/v.pdf' }).success,
    ).toBe(false);
    expect(
      assetSlotSchema.safeParse({ ...slot, type: 'tear_sheet', url: 'http://x.example.com/a.pdf' })
        .success,
    ).toBe(false);
  });

  it('hay un slot por cada uno de los 21 tipos de asset de la industria', () => {
    expect(ASSET_TYPE_CODES).toHaveLength(21);
    expect(assetSlots([])).toHaveLength(21);
    expect(assetSlots([]).every((s) => s.status === 'pending')).toBe(true);
  });
});

describe('estado "pendiente / solicitar al fabricante"', () => {
  it('un formulario vacío tiene pendientes todos los campos opcionales', () => {
    const paths = pendingPaths(base());
    expect(paths.has('identification.type')).toBe(true);
    expect(paths.has('technical.weightCapacityLbs')).toBe(true);
    // No aplica: sin COM ni gestión de cables, esos campos no están pendientes.
    expect(paths.has('logistics.comMinYards')).toBe(false);
    expect(paths.has('technical.cableManagementType')).toBe(false);
    expect(paths.size).toBe(Object.keys(PENDABLE_FIELD_PATHS).length - 3);
  });

  it('al llenar un valor deja de estar pendiente', () => {
    const form = base();
    form.technical.weightCapacityLbs = 300;
    form.logistics = { ...form.logistics, acceptsCom: true, comMinYards: 1.5 };
    const paths = pendingPaths(form);
    expect(paths.has('technical.weightCapacityLbs')).toBe(false);
    expect(paths.has('logistics.comExtraLeadTimeDays')).toBe(true);
  });

  it('la ficha es "complete" solo con los campos obligatorios', () => {
    const form = base();
    expect(deriveSpecStatus(form)).toBe('pending');
    form.technical = {
      ...form.technical,
      dimensions: { widthIn: 30 },
      materials: { frame: 'steel' },
      cableManagement: false,
    };
    form.specifications = {
      ...form.specifications,
      warrantyYears: 10,
      countryOfOrigin: 'US',
      installationRequired: false,
    };
    form.commercial = { ...form.commercial, quickship: false, baaTaaCompliant: true };
    expect(deriveSpecStatus(form)).toBe('complete');
  });

  it('cada error se ubica en su pestaña (assets según su grupo)', () => {
    const form = base();
    form.assets = [
      { type: 'epd', url: null, status: 'pending', fileName: null, effectiveDate: null },
    ];
    expect(tabOfErrorPath('commercial.basePrice', form)).toBe('commercial');
    expect(tabOfErrorPath('assets.0.url', form)).toBe('compliance');
  });
});
