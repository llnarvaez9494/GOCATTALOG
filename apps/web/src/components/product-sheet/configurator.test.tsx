// @vitest-environment jsdom
import { MESSAGES } from '@gocattalog/ui/i18n-config';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as ConfiguratorModule from './configurator';
import type { ConfigData } from './configurator';
import { ProductSheet, type ProductSheetData } from './sheet';

const addToQuote = vi.fn();
const uploadComFabric = vi.fn();
vi.mock('@/lib/trpc', () => ({
  api: {
    productSheet: {
      requestField: { mutate: vi.fn() },
      addToQuote: { mutate: (...a: unknown[]) => addToQuote(...a) as unknown },
      uploadComFabric: { mutate: (...a: unknown[]) => uploadComFabric(...a) as unknown },
    },
  },
  trpcErrorOf: () => ({ code: null, message: '' }),
}));
vi.mock('next/dynamic', () => ({
  default: () =>
    function Viewer3DStub() {
      return <div data-testid="viewer-3d-stub" />;
    },
}));
// jsdom no tiene canvas: la reducción de la foto de tela se simula.
vi.mock('./configurator', async (importOriginal) => ({
  ...(await importOriginal<typeof ConfiguratorModule>()),
  fabricFileToJpeg: () => Promise.resolve({ base64: 'QUJD', previewUrl: 'blob:fabric-1' }),
}));

const PRODUCT_ID = '20000000-0000-4000-8000-000000000001';
const vid = (n: number) => `25000000-0000-4000-8000-00000000000${String(n)}`;
const attrs = (upholstery: string, frameColor: string) => ({
  upholstery,
  frameColor,
  height: 'standard',
  arms: '4d',
  casters: 'yes',
});
const variant = (
  n: number,
  a: ReturnType<typeof attrs>,
  price: string,
  priceWithCom: string,
  quickship: boolean,
  image: string,
) => ({
  id: vid(n),
  attrs: a,
  available: true,
  imageUrl: `/demo/configurator/${image}.svg`,
  price,
  priceWithCom,
  priceDelta: (Number(price) - 540).toFixed(2),
  quickship,
});

const CONFIG: ConfigData = {
  productId: PRODUCT_ID,
  group: 'seating',
  currency: 'USD',
  visibility: 'exact',
  selectors: [
    { code: 'upholstery', values: ['fabric', 'mesh'] },
    { code: 'frameColor', values: ['black', 'graphite', 'white'] },
    { code: 'height', values: ['standard'] },
    { code: 'arms', values: ['4d'] },
    { code: 'casters', values: ['yes'] },
  ],
  variants: [
    variant(1, attrs('mesh', 'black'), '540.00', '615.00', true, 'vela-black-mesh'),
    variant(2, attrs('mesh', 'white'), '600.00', '675.00', true, 'vela-white-mesh'),
    variant(3, attrs('mesh', 'graphite'), '565.00', '640.00', false, 'vela-graphite-mesh'),
    variant(4, attrs('fabric', 'black'), '660.00', '735.00', false, 'vela-black-fabric'),
  ],
  defaultSelection: attrs('mesh', 'black'),
  basePrice: '540.00',
  basePriceWithCom: '615.00',
  baseQuickship: true,
  leadTime: { minWeeks: 1, maxWeeks: 2 },
  quickshipDays: 5,
  com: {
    accepts: true,
    extraLeadTimeDays: 10,
    minYards: '1.25',
    upcharge: '75.00',
    upchargePending: false,
  },
};

const SHEET: ProductSheetData = {
  id: PRODUCT_ID,
  sku: 'MS-VELA-TS',
  name: 'Vela Mesh Task Chair',
  manufacturer: 'Meridian Seating',
  designerName: null,
  officeCategory: 'task_seating',
  description: null,
  keyFeatures: null,
  price: {
    visibility: 'exact',
    from: '460.00',
    currency: 'USD',
    validUntil: null,
    enterpriseThreshold: 10,
  },
  leadTime: { minWeeks: 1, maxWeeks: 2, updatedAt: '2026-12-01T12:00:00.000Z' },
  availability: { status: 'in_stock', quickship: true, quickshipDays: 5 },
  certifications: [],
  baaTaa: false,
  directPurchaseEnabled: false,
  canSubmitFormalQuote: true,
  media: {
    main: '/demo/configurator/vela-black-mesh.svg',
    ambient: null,
    video: null,
    model3d: null,
  },
  specs: {
    dimensions: null,
    materials: null,
    weightCapacityLbs: null,
    warrantyYears: null,
    countryOfOrigin: null,
    moq: null,
    careNotes: null,
    terms: null,
    com: { accepts: true, minYards: '1.25', extraLeadTimeDays: 10 },
  },
  tearSheetUrl: null,
  downloads: [],
  pending: [],
  requested: [],
};

const renderConfigured = () =>
  render(
    <NextIntlClientProvider locale="es" messages={MESSAGES.es} timeZone="UTC">
      <ProductSheet initial={SHEET} config={CONFIG} />
    </NextIntlClientProvider>,
  );

const photo = () => screen.getByTestId('gallery-photo');
const price = () => screen.getByTestId('config-price').textContent;

beforeEach(() => {
  addToQuote.mockReset();
  uploadComFabric.mockReset();
});

describe('Configurador en la ficha', () => {
  it('muestra el precio de la configuración (no el "desde") y lo cambia al instante con la imagen', async () => {
    const user = userEvent.setup();
    renderConfigured();
    expect(screen.getByTestId('configurator')).toHaveTextContent('Color de estructura');
    expect(price()).toMatch(/540,00/);
    expect(screen.getByTestId('from-price')).toHaveTextContent(/Desde .*460,00/);
    expect(photo()).toHaveAttribute('src', '/demo/configurator/vela-black-mesh.svg');

    await user.click(screen.getByTestId('config-frameColor-white'));
    expect(price()).toMatch(/600,00/);
    expect(photo()).toHaveAttribute('src', '/demo/configurator/vela-white-mesh.svg');
    expect(screen.getByTestId('config-frameColor-white')).toHaveAttribute('aria-checked', 'true');
    // Sin consultar al servidor: todo sale de los valores ya calculados.
    expect(addToQuote).not.toHaveBeenCalled();
  });

  it('el indicador de quick-ship cambia con la configuración', async () => {
    const user = userEvent.setup();
    renderConfigured();
    const qs = () => screen.getByTestId('config-quickship');
    expect(qs()).toHaveAttribute('data-quickship', 'true');
    expect(qs()).toHaveTextContent('Quick-ship en 5 días');
    await user.click(screen.getByTestId('config-frameColor-graphite'));
    expect(qs()).toHaveAttribute('data-quickship', 'false');
    expect(qs()).toHaveTextContent('Sin quick-ship en esta configuración');
  });

  it('combinación inexistente: aviso, bloquea "Añadir a cotización" y sugiere la más cercana', async () => {
    const user = userEvent.setup();
    renderConfigured();
    await user.click(screen.getByTestId('config-frameColor-white'));
    await user.click(screen.getByTestId('config-upholstery-fabric')); // tela + blanco no existe
    expect(screen.getByTestId('config-unavailable')).toHaveTextContent('Combinación no disponible');
    expect(screen.getByTestId('config-unavailable')).toHaveTextContent(
      'La más cercana: Tela · Negro · Estándar · 4D · Sí',
    );
    expect(price()).toBe('—');
    expect(screen.getByTestId('add-to-quote')).toBeDisabled();
    expect(screen.getByTestId('add-blocked')).toHaveTextContent('Elige una combinación disponible');

    await user.click(screen.getByTestId('config-use-nearest'));
    expect(screen.queryByTestId('config-unavailable')).not.toBeInTheDocument();
    expect(price()).toMatch(/660,00/);
    expect(screen.getByTestId('add-to-quote')).toBeEnabled();
  });

  it('COM: suma el cargo y el plazo, quita quick-ship, aplica la tela y guarda la configuración', async () => {
    const user = userEvent.setup();
    uploadComFabric.mockResolvedValue({ fabricId: 'f0000000-0000-4000-8000-000000000001' });
    addToQuote.mockResolvedValue({ productQuantity: 2 });
    renderConfigured();
    expect(screen.getByTestId('config-com')).toHaveTextContent(/75,00.*extra por unidad/);
    await user.click(screen.getByTestId('config-com-toggle'));

    expect(price()).toMatch(/615,00/);
    expect(screen.getByTestId('lead-time')).toHaveTextContent(
      '1-2 semanas de entrega (+2 semanas por COM)',
    );
    expect(screen.getByTestId('lead-time-total')).toHaveTextContent(
      'Total con COM: 3-4 semanas de entrega',
    );
    expect(screen.getByTestId('config-quickship')).toHaveTextContent(
      'Con COM no aplica quick-ship',
    );
    // Falta la foto de la tela: todavía no se puede cotizar.
    expect(screen.getByTestId('add-to-quote')).toBeDisabled();

    await user.upload(
      screen.getByTestId('config-com-file'),
      new File(['x'], 'tela.jpg', { type: 'image/jpeg' }),
    );
    expect(uploadComFabric).toHaveBeenCalledWith({
      productId: PRODUCT_ID,
      image: { mimeType: 'image/jpeg', base64: 'QUJD' },
    });
    expect(await screen.findByTestId('config-com-swatch')).toHaveAttribute('src', 'blob:fabric-1');
    expect(screen.getByTestId('config-com-preview')).toHaveTextContent('Vista previa con tu tela');

    await user.clear(screen.getByTestId('quantity'));
    await user.type(screen.getByTestId('quantity'), '2');
    await user.click(screen.getByTestId('add-to-quote'));
    expect(addToQuote).toHaveBeenCalledWith({
      productId: PRODUCT_ID,
      quantity: 2,
      configuration: {
        selection: attrs('mesh', 'black'),
        com: { fabricId: 'f0000000-0000-4000-8000-000000000001' },
      },
    });
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Malla · Negro · Estándar · 4D · Sí',
    );
  });
});
