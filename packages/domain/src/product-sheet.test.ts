import { describe, expect, it } from 'vitest';

import { fromPrice } from './designer-links';
import { certificationBadgeOf, minConfiguredPrice, parseDimensions } from './product-sheet';

describe('minConfiguredPrice', () => {
  it('base sin variantes = base', () => {
    expect(minConfiguredPrice('685.00', [])).toBe('685.00');
  });
  it('el menor entre base y variantes DISPONIBLES (deltas negativos incluidos)', () => {
    const v = [
      { priceDelta: '45.00', available: true },
      { priceDelta: '-35.50', available: true },
      { priceDelta: '-200.00', available: false },
    ];
    expect(minConfiguredPrice('685.00', v)).toBe('649.50');
  });
  it('centavos exactos (sin errores de flotante) y nunca negativo', () => {
    expect(minConfiguredPrice('0.30', [{ priceDelta: '-0.10', available: true }])).toBe('0.20');
    expect(minConfiguredPrice('10.00', [{ priceDelta: '-50', available: true }])).toBe('0.00');
  });
  it('con banda "desde" para diseñador sin vínculo: 685 → 650', () => {
    expect(fromPrice(minConfiguredPrice('685.00', []))).toBe('650.00');
  });
});

describe('certificationBadgeOf', () => {
  it('agrupa códigos en la familia visible', () => {
    expect(certificationBadgeOf('ANSI_BIFMA_X5_1')).toBe('bifma');
    expect(certificationBadgeOf('GREENGUARD_GOLD')).toBe('greenguard');
    expect(certificationBadgeOf('TB_117_2013')).toBe('cal_117');
    expect(certificationBadgeOf('LEVEL_2')).toBe('level');
    expect(certificationBadgeOf('XYZ')).toBeNull();
  });
});

describe('parseDimensions', () => {
  it('altura como rango y altura de asiento regulable', () => {
    expect(
      parseDimensions({ widthIn: 27, depthIn: 26, heightIn: [43, 38] }, { minIn: 16, maxIn: 21 }),
    ).toEqual({
      widthIn: 27,
      depthIn: 26,
      heightIn: { min: 38, max: 43 },
      seatHeightIn: { min: 16, max: 21 },
    });
  });
  it('null si falta una medida; "no regulable" no da altura de asiento', () => {
    expect(parseDimensions({ widthIn: 27, heightIn: 30 })).toBeNull();
    expect(parseDimensions(null)).toBeNull();
    expect(
      parseDimensions({ widthIn: 60, depthIn: 30, heightIn: 29 }, { adjustable: false })
        ?.seatHeightIn,
    ).toBeNull();
  });
});
