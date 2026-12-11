import { describe, expect, it } from 'vitest';

import {
  addToQuoteInputSchema,
  buildSelectors,
  configuredLeadTime,
  configuredQuickship,
  configuredUnitPrice,
  findVariant,
  nearestVariant,
  normalizeVariantOptions,
  selectionOf,
} from './index';

const chair = (id: string, options: Record<string, unknown>, priceDelta = '0.00') => ({
  id,
  attrs: normalizeVariantOptions('seating', options),
  available: true,
  priceDelta,
});

const VARIANTS = [
  chair('mesh-black', { upholstery: 'Mesh', frame: 'black', arms: '4D' }),
  chair('mesh-white', { upholstery: 'mesh', frame: 'white', arms: '4d' }, '60.00'),
  chair('fabric-black', { upholstery: 'fabric', frame: 'black', arms: '4d' }, '120.00'),
  chair('mesh-black-noarms', { upholstery: 'mesh', frame: 'black', arms: 'none' }, '-80.00'),
];

describe('normalizeVariantOptions', () => {
  it('mapea las claves del fabricante a los atributos de la categoría', () => {
    expect(
      normalizeVariantOptions('seating', { Frame_Color: 'Black', wheels: false, grade: 'B' }),
    ).toEqual({ frameColor: 'black', casters: 'no', 'x:grade': 'b' });
    expect(normalizeVariantOptions('table', { legs: 'T', top: 'Marble' })).toEqual({
      base: 't',
      finish: 'marble',
    });
    expect(normalizeVariantOptions('storage', { finish: 'walnut', lock: true })).toEqual({
      color: 'walnut',
      lock: 'yes',
    });
  });
});

describe('selectores y combinaciones', () => {
  const selectors = buildSelectors('seating', VARIANTS);

  it('selectores en el orden de la categoría con los valores existentes', () => {
    expect(selectors).toEqual([
      { code: 'upholstery', values: ['fabric', 'mesh'] },
      { code: 'frameColor', values: ['black', 'white'] },
      { code: 'arms', values: ['4d', 'none'] },
    ]);
  });

  it('una selección existente resuelve a su variante; una inexistente a null', () => {
    const sel = selectionOf(selectors, VARIANTS[1] as (typeof VARIANTS)[number]);
    expect(findVariant(selectors, VARIANTS, sel)?.id).toBe('mesh-white');
    // Tela + estructura blanca no existe en el catálogo.
    const bad = { upholstery: 'fabric', frameColor: 'white', arms: '4d' };
    expect(findVariant(selectors, VARIANTS, bad)).toBeNull();
    // Más cercana conservando lo que se acaba de cambiar (estructura blanca).
    expect(nearestVariant(selectors, VARIANTS, bad, 'frameColor')?.id).toBe('mesh-white');
    expect(nearestVariant(selectors, VARIANTS, bad, 'upholstery')?.id).toBe('fabric-black');
  });

  it('una variante no disponible no es una combinación válida', () => {
    const off = VARIANTS.map((v) => (v.id === 'mesh-white' ? { ...v, available: false } : v));
    expect(
      findVariant(selectors, off, { upholstery: 'mesh', frameColor: 'white', arms: '4d' }),
    ).toBeNull();
  });
});

describe('precio, plazo y quick-ship de la configuración', () => {
  it('unit = base + delta + cargo COM (solo con COM activo)', () => {
    expect(
      configuredUnitPrice({
        basePrice: '540.00',
        priceDelta: '60.00',
        com: false,
        comUpcharge: '75.00',
      }),
    ).toMatchObject({ unit: '600.00', comUpcharge: '0.00' });
    expect(
      configuredUnitPrice({
        basePrice: '540.00',
        priceDelta: '60.00',
        com: true,
        comUpcharge: '75.00',
      }),
    ).toMatchObject({ unit: '675.00', variantDelta: '60.00', comUpcharge: '75.00' });
    expect(
      configuredUnitPrice({
        basePrice: '540.00',
        priceDelta: '-80.00',
        com: true,
        comUpcharge: null,
      }),
    ).toMatchObject({ unit: '460.00', comUpchargePending: true });
  });

  it('COM suma semanas al plazo: 10 días → +2 semanas', () => {
    expect(
      configuredLeadTime({ minWeeks: 6, maxWeeks: 8, com: true, comExtraLeadTimeDays: 10 }),
    ).toEqual({
      minWeeks: 6,
      maxWeeks: 8,
      comWeeks: 2,
      comPending: false,
      totalMinWeeks: 8,
      totalMaxWeeks: 10,
    });
    expect(
      configuredLeadTime({ minWeeks: 6, maxWeeks: null, com: false, comExtraLeadTimeDays: 10 }),
    ).toMatchObject({ comWeeks: 0, totalMinWeeks: 6, totalMaxWeeks: 6 });
  });

  it('quick-ship depende de la variante y se pierde con COM', () => {
    const q = (variantQuickship: boolean | null, com: boolean) =>
      configuredQuickship({ productQuickship: true, variantQuickship, com });
    expect(q(null, false)).toBe(true);
    expect(q(false, false)).toBe(false);
    expect(q(true, true)).toBe(false);
    expect(
      configuredQuickship({ productQuickship: null, variantQuickship: true, com: false }),
    ).toBe(false);
  });

  it('la entrada de "Añadir a cotización" no acepta precio ni campos extra', () => {
    const ok = addToQuoteInputSchema.safeParse({
      productId: '00000000-0000-4000-8000-000000000001',
      quantity: 1,
      configuration: { selection: { frameColor: 'black' }, com: null },
    });
    expect(ok.success).toBe(true);
    const bad = addToQuoteInputSchema.safeParse({
      productId: '00000000-0000-4000-8000-000000000001',
      quantity: 1,
      configuration: { selection: {}, unitPrice: '1.00' },
    });
    expect(bad.success).toBe(false);
  });
});
