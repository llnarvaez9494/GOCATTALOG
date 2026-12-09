import { describe, expect, it } from 'vitest';

import {
  categoriesStepSchema,
  contactStepSchema,
  fieldErrors,
  firstProductStepSchema,
  fontPresetOf,
  FONT_PRESETS,
  identityStepSchema,
  nextStoredStep,
  pricingStepSchema,
  resumeStep,
  saveStepInputSchema,
} from './onboarding';

describe('esquemas del wizard de onboarding (cliente y servidor)', () => {
  it('identidad: colores CSS válidos, logo https o ruta propia, tipografía opcional', () => {
    const ok = identityStepSchema.safeParse({
      logoUrl: '/api/assets/tenant/logo.png',
      primaryColor: '#123456',
      secondaryColor: 'rgb(10, 20, 30)',
      accentColor: '#abc',
      fontFamily: null,
    });
    expect(ok.success).toBe(true);
    const bad = identityStepSchema.safeParse({
      logoUrl: 'javascript:alert(1)',
      primaryColor: 'red; background: url(x)',
      secondaryColor: '#fff',
      accentColor: '#fff',
      fontFamily: 'x}{',
    });
    expect(bad.success).toBe(false);
    if (!bad.success) {
      expect(Object.keys(fieldErrors(bad.error)).sort()).toEqual([
        'fontFamily',
        'logoUrl',
        'primaryColor',
      ]);
    }
  });

  it('contacto: normaliza correo y sitio web; rechaza teléfonos inválidos', () => {
    const parsed = contactStepSchema.parse({
      tradeName: ' Northbeam ',
      legalName: 'Northbeam Contract LLC',
      quoteEmail: ' Quotes@Northbeam.com ',
      phone: '+1 (555) 010-2030',
      website: 'northbeam.com',
    });
    expect(parsed).toMatchObject({
      tradeName: 'Northbeam',
      quoteEmail: 'quotes@northbeam.com',
      website: 'https://northbeam.com',
    });
    expect(contactStepSchema.safeParse({ ...parsed, phone: 'call me' }).success).toBe(false);
    expect(contactStepSchema.safeParse({ ...parsed, website: 'ftp://x.com' }).success).toBe(false);
  });

  it('categorías: al menos una, sin duplicados', () => {
    expect(categoriesStepSchema.safeParse({ categories: [] }).success).toBe(false);
    expect(
      categoriesStepSchema.parse({ categories: ['lounge', 'lounge', 'storage'] }).categories,
    ).toEqual(['lounge', 'storage']);
  });

  it('precios: umbral entero ≥ 1 (acepta texto del input) y moneda soportada', () => {
    expect(pricingStepSchema.parse({ enterpriseThreshold: '25', currency: 'MXN' })).toEqual({
      enterpriseThreshold: 25,
      currency: 'MXN',
    });
    expect(pricingStepSchema.safeParse({ enterpriseThreshold: 0, currency: 'USD' }).success).toBe(
      false,
    );
    expect(pricingStepSchema.safeParse({ enterpriseThreshold: 10, currency: 'JPY' }).success).toBe(
      false,
    );
  });

  it('primer producto: se puede saltar o crear con SKU, nombre, categoría y precio', () => {
    expect(firstProductStepSchema.parse({ skip: true })).toEqual({ skip: true });
    expect(
      firstProductStepSchema.safeParse({
        skip: false,
        product: {
          sku: 'NB-100',
          name: 'Task chair',
          officeCategory: 'task_seating',
          basePrice: '420',
        },
      }).success,
    ).toBe(true);
    expect(firstProductStepSchema.safeParse({ skip: false }).success).toBe(false);
  });

  it('saveStep acepta solo pasos 1–5 con los datos de ese paso', () => {
    expect(
      saveStepInputSchema.safeParse({ step: 3, advance: true, data: { locale: 'fr' } }).success,
    ).toBe(true);
    expect(
      saveStepInputSchema.safeParse({ step: 3, advance: true, data: { locale: 'de' } }).success,
    ).toBe(false);
    expect(
      saveStepInputSchema.safeParse({ step: 6, advance: true, data: { skip: true } }).success,
    ).toBe(false);
  });

  it('tipografía: el preset se recupera del valor guardado', () => {
    expect(fontPresetOf(FONT_PRESETS.serif)).toBe('serif');
    expect(fontPresetOf(null)).toBe('default');
    expect(fontPresetOf('Comic Sans MS')).toBe('default');
  });
});

describe('guardado parcial: dónde retomar', () => {
  it('"Siguiente" avanza; "Guardar y salir" se queda en el paso', () => {
    expect(nextStoredStep(1, 1, true)).toBe(2);
    expect(nextStoredStep(2, 2, false)).toBe(2);
    expect(nextStoredStep(5, 5, true)).toBe(6);
    expect(nextStoredStep(6, 6, true)).toBe(6);
  });

  it('volver a guardar un paso anterior no hace perder el avance', () => {
    expect(nextStoredStep(4, 1, true)).toBe(4);
    expect(nextStoredStep(4, 2, false)).toBe(4);
  });

  it('al volver retoma en el paso guardado; terminado → null', () => {
    expect(resumeStep({ step: 2, completedAt: null })).toBe(2);
    expect(resumeStep({ step: 0, completedAt: null })).toBe(1);
    expect(resumeStep({ step: 9, completedAt: null })).toBe(6);
    expect(resumeStep({ step: 6, completedAt: '2026-12-09T00:00:00Z' })).toBeNull();
  });
});
