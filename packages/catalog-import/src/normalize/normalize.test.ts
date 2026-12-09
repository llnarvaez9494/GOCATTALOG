import { describe, expect, it } from 'vitest';

import { mapCategory } from './categories';
import { parseDimensions } from './dimensions';
import {
  parseCountry,
  parseLeadTimeWeeks,
  parseMaterials,
  parseWarrantyYears,
  parseWeightCapacityLbs,
} from './misc';
import { parsePrice } from './price';

describe('categorías', () => {
  it.each([
    ['Task chair', 'task_seating'],
    ['Silla operativa', 'task_seating'],
    ['Chaise de travail', 'task_seating'],
    ['Executive chair', 'executive_seating'],
    ['Silla ejecutiva', 'executive_seating'],
    ['Executive desk', 'private_office_desk'],
    ['Escritorio ejecutivo', 'private_office_desk'],
    ['Visitor chair', 'guest_seating'],
    ['Lounge', 'lounge'],
    ['Canapé', 'lounge'],
    ['Benching', 'benching'],
    ['Workstation desk', 'workstation'],
    ['Mesa de juntas', 'meeting_table'],
    ['Conference table', 'meeting_table'],
    ['Almacenamiento', 'storage'],
    ['Lateral file cabinet', 'storage'],
    ['Acoustic pod', 'acoustic'],
    ['Monitor arm', 'accessory'],
    ['private_office_desk', 'private_office_desk'],
  ])('%s → %s', (text, code) => {
    expect(mapCategory(text)).toBe(code);
  });

  it('sin pistas → null (pendiente)', () => {
    expect(mapCategory('Colección 2026')).toBeNull();
    expect(mapCategory(null)).toBeNull();
  });
});

describe('precios', () => {
  it.each([
    ['$1,249.00', 1249, 'USD'],
    ['1.249,00 €', 1249, 'EUR'],
    ['USD 1249', 1249, 'USD'],
    ['899,50 €', 899.5, 'EUR'],
    ['£2,000', 2000, 'GBP'],
    ['C$ 3,100.99', 3100.99, 'CAD'],
    ['1249', 1249, null],
    ['12.50', 12.5, null],
  ] as const)('%s → %d %s', (text, amount, currency) => {
    expect(parsePrice(text)).toEqual({ amount, currency, warnings: [] });
  });

  it('número de la celda, rango y basura', () => {
    expect(parsePrice(2750.5)?.amount).toBe(2750.5);
    expect(parsePrice('$1,249 - $1,499')).toEqual({
      amount: 1249,
      currency: 'USD',
      warnings: ['price_range'],
    });
    expect(parsePrice('Call for price')).toBeNull();
    expect(parsePrice('$0')).toBeNull();
  });
});

describe('medidas', () => {
  it('con etiquetas y rango de altura', () => {
    expect(parseDimensions('W 27 x D 26 x H 38-43 in')).toEqual({
      dimensions: { widthIn: 27, depthIn: 26, heightIn: [38, 43] },
      heightRange: { minIn: 38, maxIn: 43 },
      warnings: [],
    });
    expect(parseDimensions('27"W x 26"D x 38"H')?.dimensions).toEqual({
      widthIn: 27,
      depthIn: 26,
      heightIn: 38,
    });
  });

  it('en centímetros se convierte a pulgadas y se avisa', () => {
    const r = parseDimensions('Ancho 68 x Fondo 66 x Alto 97-109 cm');
    expect(r?.dimensions).toEqual({ widthIn: 26.8, depthIn: 26, heightIn: [38.2, 42.9] });
    expect(r?.warnings).toEqual(['converted_from_cm']);
  });

  it('sin etiquetas se asume ancho × fondo × alto (con aviso)', () => {
    const r = parseDimensions('60 x 30 x 29');
    expect(r?.dimensions).toEqual({ widthIn: 60, depthIn: 30, heightIn: 29 });
    expect(r?.warnings).toEqual(['dimensions_order_assumed']);
    expect(parseDimensions('Varies')).toBeNull();
  });
});

describe('otros campos', () => {
  it('lead time, garantía, país, capacidad, materiales', () => {
    expect(parseLeadTimeWeeks('6-8 weeks')).toBe(8);
    expect(parseLeadTimeWeeks('10 business days')).toBe(2);
    expect(parseLeadTimeWeeks('6 semanas')).toBe(6);
    expect(parseWarrantyYears('12 years')).toBe(12);
    expect(parseWarrantyYears('Lifetime')).toBeNull();
    expect(parseCountry('Made in USA')).toBe('US');
    expect(parseCountry('México')).toBe('MX');
    expect(parseCountry('Atlantis')).toBeNull();
    expect(parseWeightCapacityLbs('300 lbs')).toBe(300);
    expect(parseWeightCapacityLbs('136 kg')).toBe(300);
    expect(parseMaterials('Frame: aluminum; Seat: mesh')).toEqual({
      Frame: 'aluminum',
      Seat: 'mesh',
    });
    expect(parseMaterials('Solid oak')).toEqual({ material: 'Solid oak' });
  });
});
