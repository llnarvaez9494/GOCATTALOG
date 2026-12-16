import { describe, expect, it } from 'vitest';

import {
  canSubmitQuote,
  cartLineIssues,
  cartQuoteIssues,
  centsToMoney,
  comOf,
  directPurchaseEligibility,
  directPurchaseInputSchema,
  enterpriseProductIds,
  installationEstimateCents,
  isEnterpriseQuantity,
  isOwnFabricKey,
  moneyToCents,
  quoteTotals,
  submitQuoteInputSchema,
  updateCartQuantityInputSchema,
  variantLabel,
  type CartLineFacts,
} from './cart';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const FABRIC = `${U1}/com-33333333-3333-4333-8333-333333333333.jpg`;

const okLine: CartLineFacts = {
  productActive: true,
  productHasAvailableVariants: true,
  variantId: U2,
  variantAvailable: true,
  com: { selected: false, fabricKey: null },
  comAccepted: false,
  fabricKeyValid: false,
  lineCurrency: 'USD',
  quoteCurrency: 'USD',
};

const contact = {
  name: 'María Lumen',
  email: 'maria@studio-lumen.example.com',
  company: 'Studio Lumen',
  state: 'Texas',
};

describe('dinero en centavos', () => {
  it('convierte sin redondeos y rechaza texto inválido', () => {
    expect(moneyToCents('685.00')).toBe(68_500);
    expect(moneyToCents('1280.5')).toBe(128_050);
    expect(moneyToCents('7')).toBe(700);
    expect(moneyToCents('1.234')).toBeNaN();
    expect(moneyToCents('-5.00')).toBeNaN();
    expect(centsToMoney(265_000)).toBe('2650.00');
  });

  it('total = Σ cantidad × unitario + instalación', () => {
    const lines = [
      { quantity: 2, unitCents: 68_500 },
      { quantity: 1, unitCents: 128_000 },
    ];
    const off = quoteTotals({ lines, requiresInstallation: false });
    expect(off).toMatchObject({ units: 3, subtotalCents: 265_000, installationCents: 0 });
    expect(centsToMoney(off.totalCents)).toBe('2650.00');
    const on = quoteTotals({ lines, requiresInstallation: true });
    expect(on.installationCents).toBe(15_000);
    expect(centsToMoney(on.totalCents)).toBe('2800.00');
    expect(
      quoteTotals({ lines: [{ quantity: 1, unitCents: 1e15 }], requiresInstallation: false }),
    ).toMatchObject({ tooLarge: true });
    // installation_cost_cents es int4: muchas unidades baratas no pueden desbordarla.
    const cheap = [{ quantity: 1_431_656, unitCents: 1 }];
    expect(quoteTotals({ lines: cheap, requiresInstallation: false }).tooLarge).toBe(false);
    expect(quoteTotals({ lines: cheap, requiresInstallation: true })).toMatchObject({
      installationCents: 2_147_484_000,
      tooLarge: true,
    });
  });
});

describe('instalación: el mayor entre $150 por proyecto y $15 por unidad', () => {
  it('aplica la regla por defecto', () => {
    expect(installationEstimateCents(0)).toBe(0);
    expect(installationEstimateCents(1)).toBe(15_000);
    expect(installationEstimateCents(10)).toBe(15_000);
    expect(installationEstimateCents(11)).toBe(16_500);
    expect(installationEstimateCents(24)).toBe(36_000);
  });

  it('admite otras reglas (configurables por dealer/fabricante más adelante)', () => {
    const base = { flatPerProjectCents: 20_000, perUnitCents: 1_000 };
    expect(installationEstimateCents(30, { ...base, rule: 'flat' })).toBe(20_000);
    expect(installationEstimateCents(3, { ...base, rule: 'per_unit' })).toBe(3_000);
  });
});

describe('umbral enterprise', () => {
  it('desde el umbral inclusive, sumando las líneas del mismo producto', () => {
    expect(isEnterpriseQuantity(9, 10)).toBe(false);
    expect(isEnterpriseQuantity(10, 10)).toBe(true);
    const ids = enterpriseProductIds([
      { productId: 'a', quantity: 6, enterpriseThreshold: 10 },
      { productId: 'a', quantity: 6, enterpriseThreshold: 10 },
      { productId: 'b', quantity: 6, enterpriseThreshold: 10 },
      { productId: 'c', quantity: 4, enterpriseThreshold: 4 },
    ]);
    expect([...ids].sort()).toEqual(['a', 'c']);
  });
});

describe('snapshot de variante', () => {
  it('claves en orden de código, valores simples, nada → null', () => {
    expect(variantLabel({ upholstery: 'mesh', frame: 'black', arms: true, seat: 2 })).toBe(
      'arms: true · frame: black · seat: 2 · upholstery: mesh',
    );
    expect(variantLabel({ Z: 'x', a: 'y' })).toBe('Z: x · a: y');
    expect(variantLabel({ nested: { a: 1 }, list: [1] })).toBeNull();
    expect(variantLabel(null)).toBeNull();
    expect(variantLabel(['a'])).toBeNull();
  });
});

describe('Pre-submission Checker', () => {
  it('una línea completa no tiene problemas', () => {
    expect(cartLineIssues(okLine)).toEqual([]);
  });

  it('bloquea si falta la variante o la variante ya no está disponible', () => {
    expect(cartLineIssues({ ...okLine, variantId: null, variantAvailable: null })).toEqual([
      'VARIANT_REQUIRED',
    ]);
    expect(cartLineIssues({ ...okLine, variantAvailable: false })).toEqual(['VARIANT_UNAVAILABLE']);
    // Producto sin variantes: no se exige ninguna.
    expect(
      cartLineIssues({
        ...okLine,
        productHasAvailableVariants: false,
        variantId: null,
        variantAvailable: null,
      }),
    ).toEqual([]);
  });

  it('bloquea si falta la tela COM (o no es del diseñador)', () => {
    const com = { ...okLine, comAccepted: true };
    expect(cartLineIssues({ ...com, com: { selected: true, fabricKey: null } })).toEqual([
      'COM_FABRIC_MISSING',
    ]);
    expect(
      cartLineIssues({ ...com, com: { selected: true, fabricKey: FABRIC }, fabricKeyValid: false }),
    ).toEqual(['COM_FABRIC_MISSING']);
    expect(
      cartLineIssues({ ...com, com: { selected: true, fabricKey: FABRIC }, fabricKeyValid: true }),
    ).toEqual([]);
    expect(
      cartLineIssues({
        ...okLine,
        com: { selected: true, fabricKey: FABRIC },
        fabricKeyValid: true,
      }),
    ).toEqual(['COM_NOT_ACCEPTED']);
  });

  it('producto retirado y moneda distinta también bloquean', () => {
    expect(cartLineIssues({ ...okLine, productActive: false, lineCurrency: 'EUR' })).toEqual([
      'PRODUCT_UNAVAILABLE',
      'CURRENCY_MISMATCH',
    ]);
  });

  it('canSubmitQuote: falso con cualquier problema de línea o de cotización', () => {
    expect(canSubmitQuote([[], []], [])).toBe(true);
    expect(canSubmitQuote([[], ['VARIANT_REQUIRED']], [])).toBe(false);
    expect(canSubmitQuote([['COM_FABRIC_MISSING']], [])).toBe(false);
    expect(cartQuoteIssues({ lineCount: 0, linked: false, tooLarge: true })).toEqual([
      'EMPTY',
      'LINK_REQUIRED',
      'TOTAL_TOO_LARGE',
    ]);
    expect(canSubmitQuote([[]], ['LINK_REQUIRED'])).toBe(false);
  });

  it('comOf: COM elegido con o sin tela; configuración vieja = sin COM', () => {
    expect(comOf(null)).toEqual({ selected: false, fabricKey: null });
    expect(comOf({ com: null })).toEqual({ selected: false, fabricKey: null });
    expect(comOf({ com: { fabricKey: null } })).toEqual({ selected: true, fabricKey: null });
    expect(comOf({ com: { fabricKey: FABRIC } })).toEqual({ selected: true, fabricKey: FABRIC });
    expect(isOwnFabricKey(U1, FABRIC)).toBe(true);
    expect(isOwnFabricKey(U2, FABRIC)).toBe(false);
    expect(isOwnFabricKey(U1, `${U1}/com-../../x.jpg`)).toBe(false);
  });
});

describe('compra directa', () => {
  const direct = { directPurchaseEnabled: true, comUpchargePending: false };
  const base = { enterprise: false, blocking: false, paymentsAvailable: true };

  it('solo si TODOS los productos tienen direct_purchase_enabled', () => {
    expect(directPurchaseEligibility({ ...base, lines: [direct, direct] })).toEqual({
      eligible: true,
      reasons: [],
    });
    expect(
      directPurchaseEligibility({
        ...base,
        lines: [direct, { ...direct, directPurchaseEnabled: false }],
      }),
    ).toEqual({ eligible: false, reasons: ['NOT_ALL_DIRECT'] });
    expect(directPurchaseEligibility({ ...base, lines: [] }).reasons).toContain('NOT_ALL_DIRECT');
  });

  it('enterprise, COM sin recargo, problemas o sin pasarela también lo impiden', () => {
    const r = directPurchaseEligibility({
      lines: [{ ...direct, comUpchargePending: true }],
      enterprise: true,
      blocking: true,
      paymentsAvailable: false,
    });
    expect(r.eligible).toBe(false);
    expect(r.reasons).toEqual([
      'ENTERPRISE_QUANTITY',
      'COM_UPCHARGE_PENDING',
      'BLOCKING_ISSUES',
      'PAYMENTS_UNAVAILABLE',
    ]);
  });
});

describe('entradas del checkout', () => {
  it('cantidad entera 1..10000; sin precio del cliente', () => {
    expect(updateCartQuantityInputSchema.safeParse({ lineId: U1, quantity: 0 }).success).toBe(
      false,
    );
    expect(updateCartQuantityInputSchema.safeParse({ lineId: U1, quantity: 1.5 }).success).toBe(
      false,
    );
    expect(
      updateCartQuantityInputSchema.safeParse({ lineId: U1, quantity: 2, unitPrice: '1.00' })
        .success,
    ).toBe(false);
  });

  it('cotización: contacto completo y total esperado con dos decimales', () => {
    const ok = { quoteId: U1, contact, expectedTotal: '2650.00' };
    expect(submitQuoteInputSchema.parse(ok)).toEqual(ok);
    expect(submitQuoteInputSchema.safeParse({ ...ok, expectedTotal: '2650' }).success).toBe(false);
    expect(
      submitQuoteInputSchema.safeParse({ ...ok, contact: { ...contact, email: 'no' } }).success,
    ).toBe(false);
    expect(
      submitQuoteInputSchema.safeParse({ ...ok, contact: { ...contact, state: '' } }).success,
    ).toBe(false);
  });

  it('compra directa: solo pago simulado, ningún dato de tarjeta', () => {
    const ok = {
      quoteId: U1,
      contact,
      expectedTotal: '2650.00',
      payment: { method: 'simulated', token: 'sim_approved' },
    };
    expect(directPurchaseInputSchema.safeParse(ok).success).toBe(true);
    expect(
      directPurchaseInputSchema.safeParse({
        ...ok,
        payment: { ...ok.payment, cardNumber: '4111111111111111' },
      }).success,
    ).toBe(false);
    expect(
      directPurchaseInputSchema.safeParse({ ...ok, payment: { method: 'card', token: 'tok' } })
        .success,
    ).toBe(false);
  });
});
