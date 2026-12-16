// @vitest-environment jsdom
import { MESSAGES } from '@gocattalog/ui/i18n-config';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ProductSheet, type ProductSheetData } from './sheet';

const requestField = vi.fn();
const addToQuote = vi.fn();
vi.mock('@/lib/trpc', () => ({
  api: {
    productSheet: {
      requestField: { mutate: (...a: unknown[]) => requestField(...a) as unknown },
      addToQuote: { mutate: (...a: unknown[]) => addToQuote(...a) as unknown },
    },
  },
  trpcErrorOf: () => ({ code: null, message: '' }),
}));
// El visor 3D (WebGL) no corre en jsdom: se sustituye por un marcador.
vi.mock('next/dynamic', () => ({
  default: () =>
    function Viewer3DStub() {
      return <div data-testid="viewer-3d-stub" />;
    },
}));

const BASE: ProductSheetData = {
  id: '11111111-1111-4111-8111-111111111111',
  sku: 'NB-TS-100',
  name: 'Aria Task Chair',
  manufacturer: 'Northbeam',
  designerName: 'Studio Hale',
  officeCategory: 'task_seating',
  description: 'Silla operativa.',
  keyFeatures: ['Malla elastomérica', 'Brazos 4D'],
  price: {
    visibility: 'exact',
    from: '685.00',
    currency: 'USD',
    validUntil: '2027-03-31',
    enterpriseThreshold: 10,
  },
  leadTime: { minWeeks: 6, maxWeeks: 8, updatedAt: '2026-12-01T12:00:00.000Z' },
  availability: { status: 'in_stock', quickship: true, quickshipDays: 10 },
  certifications: [
    { standard: 'ANSI_BIFMA_X5_1', badge: 'bifma', status: 'certified', documentUrl: null },
    { standard: 'LEVEL_2', badge: 'level', status: 'certified', documentUrl: null },
    { standard: 'GREENGUARD_GOLD', badge: 'greenguard', status: 'certified', documentUrl: null },
    { standard: 'CAL_117', badge: 'cal_117', status: 'certified', documentUrl: null },
  ],
  baaTaa: true,
  directPurchaseEnabled: true,
  canSubmitFormalQuote: true,
  media: { main: null, ambient: null, video: null, model3d: null },
  specs: {
    dimensions: {
      widthIn: 27,
      depthIn: 26,
      heightIn: { min: 38, max: 43 },
      seatHeightIn: { min: 16, max: 21 },
    },
    materials: { frame: 'glass-filled nylon' },
    weightCapacityLbs: 300,
    warrantyYears: null,
    countryOfOrigin: 'USA',
    moq: 1,
    careNotes: null,
    terms: null,
    com: { accepts: true, minYards: '1.50', extraLeadTimeDays: 14 },
  },
  tearSheetUrl: 'https://files.example.com/tear_sheet.pdf',
  downloads: [
    {
      type: 'revit',
      group: 'technical',
      url: null,
      fileName: null,
      effectiveDate: null,
      requestField: 'revit',
    },
  ],
  pending: ['warranty', 'care_notes', 'revit'],
  requested: [],
};

const renderSheet = (overrides: Partial<ProductSheetData> = {}) =>
  render(
    <NextIntlClientProvider locale="es" messages={MESSAGES.es} timeZone="UTC">
      <ProductSheet initial={{ ...BASE, ...overrides }} />
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  requestField.mockReset();
  addToQuote.mockReset();
});

describe('ProductSheet', () => {
  it('cabecera: título, SKU, diseñador, precio "desde", vigencia, plazo y disponibilidad', () => {
    renderSheet();
    const header = screen.getByTestId('sheet-header');
    expect(within(header).getByRole('heading', { name: 'Aria Task Chair' })).toBeInTheDocument();
    expect(header).toHaveTextContent('NB-TS-100');
    expect(header).toHaveTextContent('Studio Hale');
    expect(screen.getByTestId('from-price').textContent).toMatch(/685,00/);
    expect(screen.getByTestId('price-valid-until')).toHaveTextContent(
      'Precio válido hasta: 31 mar 2027',
    );
    expect(screen.getByTestId('lead-time')).toHaveTextContent(
      '6-8 semanas (Actualizado: 1 dic 2026)',
    );
    expect(screen.getByTestId('availability')).toHaveTextContent('En stock');
    expect(screen.getByTestId('availability')).toHaveTextContent('Quick-ship · 10 días');
  });

  it('badges de certificación en la cabecera, antes de la galería en el DOM', () => {
    renderSheet();
    const badges = screen.getByTestId('certification-badges');
    for (const id of ['bifma', 'level', 'greenguard', 'cal_117', 'baa_taa']) {
      expect(within(badges).getByTestId(`badge-${id}`)).toBeInTheDocument();
    }
    const gallery = screen.getByTestId('product-gallery');
    // DOCUMENT_POSITION_FOLLOWING (4): la galería va DESPUÉS de los badges (móvil: sin scroll).
    expect(badges.compareDocumentPosition(gallery) & 4).toBe(4);
  });

  it('sin BAA/TAA no hay badge BAA/TAA', () => {
    renderSheet({ baaTaa: false });
    expect(screen.queryByTestId('badge-baa_taa')).toBeNull();
  });

  it('"Comprar ahora" solo con direct_purchase_enabled', () => {
    const { unmount } = renderSheet({ directPurchaseEnabled: true });
    expect(screen.getByTestId('buy-now')).toBeInTheDocument();
    unmount();
    renderSheet({ directPurchaseEnabled: false });
    expect(screen.queryByTestId('buy-now')).toBeNull();
    expect(screen.getByTestId('add-to-quote')).toBeInTheDocument();
  });

  it('"Añadir a cotización" envía la cantidad; cantidad inválida deshabilita', async () => {
    addToQuote.mockResolvedValue({ quoteId: 'q', itemCount: 1, productQuantity: 3 });
    const user = userEvent.setup();
    renderSheet();
    const qty = screen.getByTestId('quantity');
    await user.clear(qty);
    await user.type(qty, '0');
    expect(screen.getByTestId('add-to-quote')).toBeDisabled();
    await user.clear(qty);
    await user.type(qty, '3');
    await user.click(screen.getByTestId('add-to-quote'));
    expect(addToQuote).toHaveBeenCalledWith({ productId: BASE.id, quantity: 3 });
    expect(await screen.findByText(/Llevas 3 unidades/)).toBeInTheDocument();
    expect(screen.getByTestId('view-cart')).toHaveAttribute('href', '/cart');
  });

  it('desde el carrito (?replaceLine&qty): reemplaza esa línea con su cantidad, una sola vez', async () => {
    const LINE = '99999999-9999-4999-8999-999999999999';
    window.history.replaceState(null, '', `/products/${BASE.id}?replaceLine=${LINE}&qty=3`);
    addToQuote.mockResolvedValue({ quoteId: 'q', itemCount: 1, productQuantity: 3 });
    const user = userEvent.setup();
    renderSheet();
    expect(screen.getByTestId('replace-notice')).toBeInTheDocument();
    expect(screen.getByTestId('quantity')).toHaveValue(3);
    await user.click(screen.getByTestId('add-to-quote'));
    expect(addToQuote).toHaveBeenCalledWith({
      productId: BASE.id,
      quantity: 3,
      replaceLineId: LINE,
    });
    expect(window.location.search).toBe('');
    expect(screen.queryByTestId('replace-notice')).toBeNull();
    window.history.replaceState(null, '', '/');
  });

  it('"Comprar ahora" añade al carrito y lleva al checkout', async () => {
    addToQuote.mockResolvedValue({ quoteId: 'q', itemCount: 1, productQuantity: 1 });
    const user = userEvent.setup();
    renderSheet({ directPurchaseEnabled: true });
    await user.click(screen.getByTestId('buy-now'));
    expect(addToQuote).toHaveBeenCalledWith({ productId: BASE.id, quantity: 1 });
    expect(await screen.findByText(/Revisa el carrito para comprar ahora/)).toBeInTheDocument();
    expect(screen.getByTestId('view-cart')).toHaveAttribute('href', '/cart');
  });

  it('pestaña Medidas: dibujo técnico con líneas de cota', async () => {
    const user = userEvent.setup();
    renderSheet();
    await user.click(screen.getByTestId('tab-measures'));
    const panel = screen.getByTestId('measures-panel');
    const drawing = within(panel).getByTestId('technical-drawing');
    // Ancho, alto (frontal), fondo y asiento (lateral).
    expect(within(drawing).getAllByTestId('dimension-line')).toHaveLength(4);
    expect(drawing).toHaveTextContent('Ancho 27" · 69 cm');
    expect(drawing).toHaveTextContent('Alto 38–43" · 97–109 cm');
    expect(within(panel).getByTestId('specs-table')).toHaveTextContent('300 lb (136 kg)');
  });

  it('campo pendiente: "Solicitar" registra la demanda y queda como solicitado', async () => {
    requestField.mockResolvedValue({ field: 'warranty', alreadyRequested: false });
    const user = userEvent.setup();
    renderSheet();
    await user.click(screen.getByRole('tab', { name: 'Especificaciones' }));
    const pending = screen.getByTestId('pending-warranty');
    expect(pending).toHaveTextContent('Pendiente / solicitar al fabricante');
    await user.click(within(pending).getByTestId('request-warranty'));
    expect(requestField).toHaveBeenCalledWith({ productId: BASE.id, field: 'warranty' });
    expect(await within(pending).findByText('Solicitado al fabricante')).toBeInTheDocument();
  });

  it('miniaturas: clic cambia la vista principal (dibujo técnico)', async () => {
    const user = userEvent.setup();
    renderSheet();
    expect(screen.getByTestId('gallery-main')).toHaveAttribute('data-kind', 'photo');
    await user.click(screen.getByTestId('thumb-drawing'));
    expect(screen.getByTestId('gallery-main')).toHaveAttribute('data-kind', 'drawing');
    expect(
      within(screen.getByTestId('gallery-main')).getByTestId('technical-drawing'),
    ).toBeInTheDocument();
  });
});
