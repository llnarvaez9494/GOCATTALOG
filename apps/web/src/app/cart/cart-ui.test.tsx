// @vitest-environment jsdom
import { MESSAGES } from '@gocattalog/ui/i18n-config';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { QuoteReceipt } from '../quotes/[quoteId]/receipt';
import { CartView, type CartData, type CartSectionData } from './cart-view';

const { push, m } = vi.hoisted(() => ({
  push: vi.fn(),
  m: {
    get: vi.fn(),
    updateQuantity: vi.fn(),
    removeLine: vi.fn(),
    setInstallation: vi.fn(),
    attachComFabric: vi.fn(),
    submitFormal: vi.fn(),
    purchase: vi.fn(),
    receipt: vi.fn(),
  },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/components/product-sheet/configurator', () => ({ fabricFileToJpeg: vi.fn() }));
vi.mock('@/lib/trpc', () => {
  const qq = (fn: (...a: unknown[]) => unknown) => ({
    query: (...a: unknown[]) => fn(...a),
    mutate: (...a: unknown[]) => fn(...a),
  });
  return {
    api: {
      cart: {
        get: qq((...a) => m.get(...a)),
        count: qq(() => Promise.resolve({ lines: 0, units: 0 })),
        updateQuantity: qq((...a) => m.updateQuantity(...a)),
        removeLine: qq((...a) => m.removeLine(...a)),
        setInstallation: qq((...a) => m.setInstallation(...a)),
        attachComFabric: qq((...a) => m.attachComFabric(...a)),
      },
      quotes: {
        submitFormal: qq((...a) => m.submitFormal(...a)),
        purchase: qq((...a) => m.purchase(...a)),
        receipt: qq((...a) => m.receipt(...a)),
      },
      productSheet: { uploadComFabric: qq(() => Promise.resolve({ fabricId: 'f' })) },
    },
    trpcErrorOf: (e: unknown) => ({
      code: (e as { code?: string }).code ?? null,
      message: e instanceof Error ? e.message : '',
    }),
  };
});

const wrap = (ui: ReactNode) =>
  render(
    <NextIntlClientProvider locale="es" messages={MESSAGES.es}>
      {ui}
    </NextIntlClientProvider>,
  );

const QUOTE = '11111111-1111-4111-8111-111111111111';
const LINE = '22222222-2222-4222-8222-222222222222';
const LINE2 = '33333333-3333-4333-8333-333333333333';

type Line = CartSectionData['lines'][number];
const line = (patch: Partial<Line> = {}): Line => ({
  id: LINE,
  productId: '44444444-4444-4444-8444-444444444444',
  productName: 'Aria Task Chair',
  variantId: '55555555-5555-4555-8555-555555555555',
  variantName: 'frame: black · upholstery: mesh',
  sku: 'NB-TS-100',
  imageUrl: null,
  quantity: 2,
  unitPrice: '685.00',
  lineTotal: '1370.00',
  enterprise: false,
  enterpriseThreshold: 10,
  directPurchaseEnabled: true,
  com: null,
  issues: [],
  ...patch,
});

const section = (patch: Partial<CartSectionData> = {}): CartSectionData => ({
  quoteId: QUOTE,
  tenant: { id: 't', name: 'Northbeam Contract (demo)' },
  currency: 'USD',
  priceVisibility: 'exact',
  lines: [line()],
  quoteIssues: [],
  canSubmit: true,
  requiresInstallation: false,
  installationCost: '0.00',
  installationPricing: { flat: '150.00', perUnit: '15.00' },
  units: 2,
  subtotal: '1370.00',
  total: '1370.00',
  enterprise: false,
  directPurchase: { eligible: true, reasons: [] },
  routing: {
    kind: 'manufacturer',
    recipientName: 'Northbeam',
    dealerOptions: [],
    defaultDealerId: null,
  },
  ...patch,
});

const cart = (sections: CartSectionData[]): CartData => ({
  sections,
  contactDefaults: {
    name: 'María Lumen',
    email: 'maria@studio-lumen.example.com',
    company: 'Studio Lumen',
  },
  paymentsAvailable: true,
});

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  push.mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('carrito', () => {
  it('vacío: estado vacío con enlace al catálogo', async () => {
    m.get.mockResolvedValue(cart([]));
    wrap(<CartView />);
    expect(await screen.findByTestId('cart-empty')).toHaveTextContent('Tu carrito está vacío');
  });

  it('muestra producto, variante, cantidad y precio; cambiar la cantidad llama al servidor', async () => {
    m.get.mockResolvedValue(cart([section()]));
    m.updateQuantity.mockResolvedValue({});
    const user = userEvent.setup();
    wrap(<CartView />);
    const row = await screen.findByTestId('cart-line');
    expect(row).toHaveTextContent('Aria Task Chair');
    expect(row).toHaveTextContent('frame: black · upholstery: mesh');
    expect(within(row).getByTestId('cart-line-qty')).toHaveValue(2);
    expect(within(row).getByTestId('cart-line-unit-price')).toHaveTextContent('685,00');
    await user.click(within(row).getByTestId('cart-line-qty-inc'));
    expect(m.updateQuantity).toHaveBeenCalledWith({ lineId: LINE, quantity: 3 });
    const qty = within(row).getByTestId('cart-line-qty');
    await user.clear(qty);
    await user.type(qty, '7{Enter}');
    expect(m.updateQuantity).toHaveBeenLastCalledWith({ lineId: LINE, quantity: 7 });
    // Tras cada cambio se vuelve a leer el carrito.
    await waitFor(() => {
      expect(m.get.mock.calls.length).toBeGreaterThanOrEqual(3);
    });
  });

  it('badge "Cotización Enterprise" en la línea enterprise', async () => {
    m.get.mockResolvedValue(
      cart([section({ lines: [line({ quantity: 12, enterprise: true })], enterprise: true })]),
    );
    wrap(<CartView />);
    expect(await screen.findByTestId('enterprise-badge')).toHaveTextContent(
      'Cotización Enterprise',
    );
  });

  it('Pre-submission Checker: sin variante o sin tela COM bloquea "Solicitar Cotización"', async () => {
    m.get.mockResolvedValue(
      cart([
        section({
          canSubmit: false,
          lines: [
            line({ variantId: null, variantName: null, issues: ['VARIANT_REQUIRED'] }),
            line({
              id: LINE2,
              com: { selected: true, fabricPending: true, upchargePending: true },
              issues: ['COM_FABRIC_MISSING'],
            }),
          ],
          directPurchase: { eligible: false, reasons: ['COM_UPCHARGE_PENDING', 'BLOCKING_ISSUES'] },
        }),
      ]),
    );
    wrap(<CartView />);
    const checker = await screen.findByTestId('pre-submit-checker');
    const codes = within(checker)
      .getAllByTestId('checker-issue')
      .map((i) => i.getAttribute('data-code'));
    expect(codes).toEqual(['VARIANT_REQUIRED', 'COM_FABRIC_MISSING']);
    expect(checker).toHaveTextContent('Falta elegir la variante.');
    expect(checker).toHaveTextContent('Falta la tela COM.');
    expect(screen.getByTestId('submit-quote')).toBeDisabled();
    expect(screen.queryByTestId('cart-buy-now')).toBeNull();
    expect(screen.getByTestId('com-fabric-upload')).toBeInTheDocument();
  });

  it('instalación: el checkbox llama al servidor y el total incluye el costo', async () => {
    m.get
      .mockResolvedValueOnce(cart([section()]))
      .mockResolvedValue(
        cart([
          section({ requiresInstallation: true, installationCost: '150.00', total: '1520.00' }),
        ]),
      );
    m.setInstallation.mockResolvedValue({});
    const user = userEvent.setup();
    wrap(<CartView />);
    await user.click(await screen.findByTestId('installation-toggle'));
    expect(m.setInstallation).toHaveBeenCalledWith({ quoteId: QUOTE, requiresInstallation: true });
    expect(await screen.findByTestId('installation-cost')).toHaveTextContent('150,00');
    expect(screen.getByTestId('cart-total')).toHaveTextContent(/1\.?520,00/);
  });

  it('"Comprar ahora" solo si la sección es elegible', async () => {
    m.get.mockResolvedValue(
      cart([section({ directPurchase: { eligible: false, reasons: ['NOT_ALL_DIRECT'] } })]),
    );
    const { unmount } = wrap(<CartView />);
    expect(await screen.findByTestId('direct-purchase-unavailable')).toHaveTextContent(
      'no todos los productos admiten compra directa',
    );
    expect(screen.queryByTestId('cart-buy-now')).toBeNull();
    unmount();
    m.get.mockResolvedValue(cart([section()]));
    wrap(<CartView />);
    expect(await screen.findByTestId('cart-buy-now')).toBeInTheDocument();
  });

  it('"Solicitar Cotización" envía datos + total esperado y abre el resumen', async () => {
    m.get.mockResolvedValue(cart([section()]));
    m.submitFormal.mockResolvedValue({ quoteId: QUOTE });
    const user = userEvent.setup();
    wrap(<CartView />);
    await user.type(await screen.findByTestId('checkout-state'), 'Texas');
    await user.click(screen.getByTestId('submit-quote'));
    expect(m.submitFormal).toHaveBeenCalledWith({
      quoteId: QUOTE,
      contact: {
        name: 'María Lumen',
        email: 'maria@studio-lumen.example.com',
        company: 'Studio Lumen',
        state: 'Texas',
      },
      expectedTotal: '1370.00',
    });
    await waitFor(() => {
      expect(push).toHaveBeenCalledWith(`/quotes/${QUOTE}`);
    });
  });

  it('sin estado: no envía y pide completar los datos', async () => {
    m.get.mockResolvedValue(cart([section()]));
    const user = userEvent.setup();
    wrap(<CartView />);
    await user.click(await screen.findByTestId('submit-quote'));
    expect(m.submitFormal).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Completa nombre');
  });

  it('"Comprar ahora" → pago simulado sin campos de tarjeta', async () => {
    m.get.mockResolvedValue(cart([section()]));
    m.purchase.mockResolvedValue({ quoteId: QUOTE });
    const user = userEvent.setup();
    wrap(<CartView />);
    await user.type(await screen.findByTestId('checkout-state'), 'Texas');
    await user.click(screen.getByTestId('cart-buy-now'));
    const panel = screen.getByTestId('simulated-payment');
    expect(panel).toHaveTextContent('no se conecta con PayTrace ni Stripe');
    expect(within(panel).queryAllByRole('textbox')).toHaveLength(0);
    await user.click(within(panel).getByTestId('simulated-pay'));
    expect(m.purchase).toHaveBeenCalledWith(
      expect.objectContaining({
        quoteId: QUOTE,
        expectedTotal: '1370.00',
        payment: { method: 'simulated', token: 'sim_approved' },
      }),
    );
    await waitFor(() => {
      expect(push).toHaveBeenCalledWith(`/quotes/${QUOTE}`);
    });
  });

  it('precio cambiado: avisa y vuelve a leer el carrito', async () => {
    m.get.mockResolvedValue(cart([section()]));
    m.submitFormal.mockRejectedValue(new Error('QUOTE_TOTAL_CHANGED'));
    const user = userEvent.setup();
    wrap(<CartView />);
    await user.type(await screen.findByTestId('checkout-state'), 'Texas');
    await user.click(screen.getByTestId('submit-quote'));
    expect(await screen.findByTestId('cart-error')).toHaveTextContent('Los precios cambiaron');
    await waitFor(() => {
      expect(m.get).toHaveBeenCalledTimes(2);
    });
  });

  const DEALER_A = '66666666-6666-4666-8666-666666666661';
  const DEALER_B = '66666666-6666-4666-8666-666666666662';
  const twoDealers = (
    options = [
      { id: DEALER_A, name: 'Atlas Office Dealers' },
      { id: DEALER_B, name: 'Bayside Interiors' },
    ],
  ) =>
    section({
      routing: {
        kind: 'dealer',
        recipientName: 'Atlas Office Dealers',
        dealerOptions: options,
        defaultDealerId: DEALER_A,
      },
    });

  it('el destinatario mostrado sigue al dealer elegido, y es el que se envía', async () => {
    m.get.mockResolvedValue(cart([twoDealers()]));
    m.submitFormal.mockResolvedValue({ quoteId: QUOTE });
    const user = userEvent.setup();
    wrap(<CartView />);
    expect(await screen.findByTestId('cart-routing')).toHaveTextContent('Atlas Office Dealers');
    await user.selectOptions(screen.getByTestId('checkout-dealer'), DEALER_B);
    expect(screen.getByTestId('cart-routing')).toHaveTextContent('Bayside Interiors');
    await user.type(screen.getByTestId('checkout-state'), 'Texas');
    await user.click(screen.getByTestId('submit-quote'));
    expect(m.submitFormal).toHaveBeenCalledWith(expect.objectContaining({ dealerId: DEALER_B }));
  });

  it('dealer elegido que deja de ser opción → vuelve al dealer por defecto', async () => {
    m.get.mockResolvedValueOnce(cart([twoDealers()]));
    m.updateQuantity.mockResolvedValue({});
    const user = userEvent.setup();
    wrap(<CartView />);
    await user.selectOptions(await screen.findByTestId('checkout-dealer'), DEALER_B);
    // Tras releer, el vínculo con Bayside ya no existe (solo queda Atlas).
    m.get.mockResolvedValue(cart([twoDealers([{ id: DEALER_A, name: 'Atlas Office Dealers' }])]));
    await user.click(screen.getByTestId('cart-line-qty-inc'));
    await waitFor(() => {
      expect(screen.getByTestId('cart-routing')).toHaveTextContent('Atlas Office Dealers');
    });
    m.submitFormal.mockResolvedValue({ quoteId: QUOTE });
    await user.type(screen.getByTestId('checkout-state'), 'Texas');
    await user.click(screen.getByTestId('submit-quote'));
    expect(m.submitFormal).toHaveBeenCalledWith(expect.objectContaining({ dealerId: DEALER_A }));
  });

  it('con el pago simulado abierto, ningún submit dispara un camino por el otro', async () => {
    m.get.mockResolvedValue(cart([section()]));
    m.purchase.mockResolvedValue({ quoteId: QUOTE });
    const user = userEvent.setup();
    wrap(<CartView />);
    await user.type(await screen.findByTestId('checkout-state'), 'Texas');
    await user.click(screen.getByTestId('cart-buy-now'));
    // "Solicitar Cotización" queda deshabilitado mientras se paga; Enter no envía nada.
    expect(screen.getByTestId('submit-quote')).toBeDisabled();
    await user.type(screen.getByTestId('checkout-state'), '{Enter}');
    expect(m.purchase).not.toHaveBeenCalled();
    expect(m.submitFormal).not.toHaveBeenCalled();
    // Cancelar el pago devuelve el camino A.
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.getByTestId('submit-quote')).toBeEnabled();
  });

  it('si la sección deja de ser elegible con el pago abierto, vuelve el camino A', async () => {
    m.get.mockResolvedValueOnce(cart([section()]));
    m.purchase.mockRejectedValue(new Error('QUOTE_NOT_DIRECT_PURCHASE'));
    const user = userEvent.setup();
    wrap(<CartView />);
    await user.type(await screen.findByTestId('checkout-state'), 'Texas');
    await user.click(screen.getByTestId('cart-buy-now'));
    // El fabricante quitó la compra directa: el pago falla y la relectura ya no es elegible.
    m.get.mockResolvedValue(
      cart([section({ directPurchase: { eligible: false, reasons: ['NOT_ALL_DIRECT'] } })]),
    );
    await user.click(screen.getByTestId('simulated-pay'));
    expect(await screen.findByTestId('cart-error')).toHaveTextContent(
      'ya no admite compra directa',
    );
    await waitFor(() => {
      expect(screen.queryByTestId('simulated-payment')).toBeNull();
    });
    expect(screen.getByTestId('submit-quote')).toBeEnabled();
  });
  it('cambio de cantidad rechazado: el campo vuelve a la cantidad real', async () => {
    m.get.mockResolvedValue(cart([section()]));
    m.updateQuantity.mockRejectedValue(new Error('CART_LINE_NOT_FOUND'));
    const user = userEvent.setup();
    wrap(<CartView />);
    const qty = await screen.findByTestId('cart-line-qty');
    await user.clear(qty);
    await user.type(qty, '9{Enter}');
    expect(await screen.findByTestId('cart-error')).toHaveTextContent('ya no está en el carrito');
    await waitFor(() => {
      expect(screen.getByTestId('cart-line-qty')).toHaveValue(2);
    });
  });

  it('"Elegir variante" abre la ficha para REEMPLAZAR esa línea, con su cantidad', async () => {
    m.get.mockResolvedValue(
      cart([
        section({
          canSubmit: false,
          lines: [
            line({ variantId: null, variantName: null, quantity: 3, issues: ['VARIANT_REQUIRED'] }),
          ],
        }),
      ]),
    );
    wrap(<CartView />);
    expect(await screen.findByTestId('cart-line-configure')).toHaveAttribute(
      'href',
      `/products/44444444-4444-4444-8444-444444444444?replaceLine=${LINE}&qty=3`,
    );
  });

  it('respuestas fuera de orden: gana la lectura más reciente (dos secciones)', async () => {
    const QUOTE_B = '77777777-7777-4777-8777-777777777777';
    const two = (totalB: string) =>
      cart([
        section(),
        section({
          quoteId: QUOTE_B,
          tenant: { id: 't2', name: 'Meridian' },
          lines: [line({ id: LINE2 })],
          total: totalB,
        }),
      ]);
    let resolveOld: (v: CartData) => void = () => undefined;
    m.get
      .mockResolvedValueOnce(two('1370.00'))
      .mockImplementationOnce(
        () =>
          new Promise<CartData>((r) => {
            resolveOld = r;
          }),
      )
      .mockResolvedValueOnce(two('1520.00'));
    m.updateQuantity.mockResolvedValue({});
    m.setInstallation.mockResolvedValue({});
    const user = userEvent.setup();
    wrap(<CartView />);
    const [secA, secB] = await screen.findAllByTestId('cart-section');
    // Sección A: su relectura (2ª) queda colgada.
    await user.click(within(secA as HTMLElement).getByTestId('cart-line-qty-inc'));
    // Sección B: su relectura (3ª) responde primero, con el total nuevo.
    await user.click(within(secB as HTMLElement).getByTestId('installation-toggle'));
    await waitFor(() => {
      expect(screen.getAllByTestId('cart-total')[1]).toHaveTextContent(/1\.?520,00/);
    });
    // Llega tarde la 2ª (vieja): no pisa la vista.
    await act(async () => {
      resolveOld(two('1370.00'));
      await Promise.resolve();
    });
    expect(screen.getAllByTestId('cart-total')[1]).toHaveTextContent(/1\.?520,00/);
  });
});

describe('resumen post-checkout', () => {
  const receipt = (patch: Record<string, unknown> = {}) => ({
    quoteId: QUOTE,
    status: 'submitted',
    orderType: 'quote',
    currency: 'USD',
    manufacturerName: 'Northbeam',
    routedTo: 'dealer',
    recipientName: 'Atlas Office Dealers (demo)',
    submittedAt: '2026-12-15T12:00:00.000Z',
    lines: [
      {
        id: LINE,
        productName: 'Aria Task Chair',
        variantName: 'frame: black · upholstery: mesh',
        quantity: 2,
        unitPrice: '685.00',
        lineTotal: '1370.00',
      },
    ],
    subtotal: '1370.00',
    requiresInstallation: true,
    installationCost: '150.00',
    total: '1520.00',
    paymentReference: null,
    ...patch,
  });

  it('"¡Cotización Enviada!" con destinatario y descarga simulada', async () => {
    m.receipt.mockResolvedValue(receipt());
    const createObjectURL = vi.fn(() => 'blob:x');
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    const user = userEvent.setup();
    wrap(<QuoteReceipt quoteId={QUOTE} />);
    expect(await screen.findByTestId('receipt-title')).toHaveTextContent('¡Cotización Enviada!');
    expect(screen.getByTestId('receipt-recipient')).toHaveTextContent(
      'Dealer: Atlas Office Dealers',
    );
    expect(screen.getByTestId('receipt-installation')).toHaveTextContent('150,00');
    expect(screen.getByTestId('receipt-total')).toHaveTextContent(/1\.?520,00/);
    await user.click(screen.getByTestId('receipt-pdf'));
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('"¡Pago Exitoso!" en la compra directa, con referencia de pago', async () => {
    m.receipt.mockResolvedValue(
      receipt({ orderType: 'direct_purchase', status: 'ordered', paymentReference: 'SIM-ABC-1' }),
    );
    wrap(<QuoteReceipt quoteId={QUOTE} />);
    expect(await screen.findByTestId('receipt-title')).toHaveTextContent('¡Pago Exitoso!');
    expect(screen.getByTestId('receipt-payment-reference')).toHaveTextContent('SIM-ABC-1');
  });
});
