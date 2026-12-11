// @vitest-environment jsdom
import { MESSAGES } from '@gocattalog/ui/i18n-config';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';

import { ReplaceView, type ReplaceData, type ReplaceViewProps } from './replace-panel';

vi.mock('@/lib/trpc', () => ({
  api: {},
  trpcErrorOf: () => ({ code: null, message: '' }),
}));

const PRODUCT = {
  productId: '00000000-0000-4000-8000-000000000001',
  variantId: null,
  name: 'Vela Mesh Task Chair',
};

const RENDER = {
  id: '44444444-4444-4444-8444-444444444444',
  attempt: 1,
  status: 'succeeded' as const,
  error: null,
  viewUrl: '/api/space-photos/file?token=after',
  width: 1024,
  height: 768,
  savedAt: null,
  createdAt: '2026-12-11T15:00:00.000Z',
  kind: 'replace' as const,
};

const DATA: ReplaceData = {
  sessionId: '22222222-2222-4222-8222-222222222222',
  photoId: '33333333-3333-4333-8333-333333333333',
  objectId: 'ai-1',
  objectLabel: 'task chair',
  product: { id: PRODUCT.productId, name: PRODUCT.name, sku: 'MS-VELA', manufacturer: 'Meridian' },
  premium: false,
  regenerations: { used: 1, limit: 3, remaining: 2 },
  render: {
    id: '44444444-4444-4444-8444-444444444444',
    attempt: 1,
    status: 'succeeded',
    error: null,
    viewUrl: '/api/space-photos/file?token=after',
    width: 1024,
    height: 768,
    savedAt: null,
    createdAt: '2026-12-11T15:00:00.000Z',
    kind: 'replace',
  },
};

function setup(props: Partial<ReplaceViewProps> = {}) {
  const handlers = {
    onBack: vi.fn(),
    onSaved: vi.fn(),
    onRegenerate: vi.fn(),
    onSave: vi.fn(),
    onUpgradeOpenChange: vi.fn(),
  };
  render(
    <NextIntlClientProvider locale="es" messages={MESSAGES.es}>
      <ReplaceView
        photoId={DATA.photoId}
        photoUrl="/api/space-photos/file?token=before"
        objectId="ai-1"
        objectName="Silla operativa"
        product={PRODUCT}
        data={DATA}
        busy={false}
        error={null}
        saving={false}
        upgradeOpen={false}
        {...handlers}
        {...props}
      />
    </NextIntlClientProvider>,
  );
  return handlers;
}

describe('ReplaceView', () => {
  it('antes/después con deslizador; se puede ver lado a lado', async () => {
    const user = userEvent.setup();
    setup();
    const compare = screen.getByTestId('before-after');
    expect(within(compare).getByAltText('Foto original del espacio')).toHaveAttribute(
      'src',
      '/api/space-photos/file?token=before',
    );
    const after = screen.getByTestId('before-after-after');
    expect(after).toHaveAttribute('src', '/api/space-photos/file?token=after');
    expect(after).toHaveStyle({ clipPath: 'inset(0 0 0 50%)' });
    const slider = screen.getByLabelText('Mover el divisor entre antes y después');
    fireEvent.change(slider, { target: { value: '20' } });
    expect(after).toHaveStyle({ clipPath: 'inset(0 0 0 20%)' });

    await user.click(screen.getByRole('button', { name: 'Lado a lado' }));
    const side = screen.getByTestId('finder-replace-side');
    expect(within(side).getByText('Antes')).toBeInTheDocument();
    expect(within(side).getByText('Después')).toBeInTheDocument();
  });

  it('botones: Guardar (primario), Regenerar con lo que queda, Volver al catálogo', async () => {
    const user = userEvent.setup();
    const h = setup();
    expect(screen.getByText('Reemplaza: Silla operativa')).toBeInTheDocument();
    await user.click(screen.getByTestId('finder-replace-save'));
    expect(h.onSave).toHaveBeenCalledOnce();
    const regen = screen.getByTestId('finder-replace-regenerate');
    expect(regen).toHaveTextContent('Regenerar (quedan 2 regeneraciones)');
    await user.click(regen);
    expect(h.onRegenerate).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('button', { name: 'Volver al catálogo' }));
    expect(h.onBack).toHaveBeenCalledOnce();
  });

  it('guardado: el botón queda deshabilitado como "Guardada en el proyecto"', () => {
    setup({ data: { ...DATA, render: { ...RENDER, savedAt: '2026-12-11T15:01:00.000Z' } } });
    const save = screen.getByTestId('finder-replace-save');
    expect(save).toHaveTextContent('Guardada en el proyecto');
    expect(save).toBeDisabled();
  });

  it('generando: esqueleto y botones deshabilitados', () => {
    setup({ busy: true });
    expect(screen.getByTestId('finder-replace-generating')).toBeInTheDocument();
    expect(screen.getByText('Generando la foto con Vela Mesh Task Chair…')).toBeInTheDocument();
    expect(screen.getByTestId('finder-replace-regenerate')).toBeDisabled();
    expect(screen.getByTestId('finder-replace-save')).toBeDisabled();
  });

  it('error del proveedor: mensaje y reintento', async () => {
    const user = userEvent.setup();
    const h = setup({
      data: {
        ...DATA,
        render: { ...RENDER, status: 'failed', error: 'provider', viewUrl: null },
      },
    });
    expect(screen.getByTestId('finder-replace-error')).toHaveTextContent(
      'No se pudo generar la imagen',
    );
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(h.onRegenerate).toHaveBeenCalledOnce();
  });

  it('sin regeneraciones: modal "Pásate a Premium"', () => {
    setup({
      data: { ...DATA, regenerations: { used: 3, limit: 3, remaining: 0 } },
      upgradeOpen: true,
    });
    expect(screen.getByTestId('finder-replace-regenerate')).toHaveTextContent(
      'Regenerar (sin regeneraciones)',
    );
    const modal = screen.getByTestId('finder-replace-upgrade');
    expect(within(modal).getByText('Pásate a Premium')).toBeInTheDocument();
    expect(modal).toHaveTextContent('3 regeneraciones por reemplazo');
  });
});
