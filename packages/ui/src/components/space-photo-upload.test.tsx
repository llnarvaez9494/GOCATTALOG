import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';

import es from '../i18n/messages/es.json';
import type { UploadState } from '../upload';
import { SpacePhotoUpload } from './space-photo-upload';

function setup(state: UploadState) {
  const props = { onSelect: vi.fn(), onRetry: vi.fn(), onReset: vi.fn() };
  render(
    <NextIntlClientProvider locale="es" messages={es}>
      <SpacePhotoUpload state={state} {...props} />
    </NextIntlClientProvider>,
  );
  return props;
}

describe('SpacePhotoUpload', () => {
  it('vacío: zona grande con el tip, "Subir foto" y "Tomar foto" (cámara trasera, HEIC admitido)', async () => {
    const props = setup({ status: 'idle' });
    expect(
      screen.getByText(
        'Sube una foto de tu espacio de oficina: open plan, sala de reuniones u oficina privada',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Subir foto/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tomar foto/ })).toBeInTheDocument();
    const camera = screen.getByTestId('space-photo-camera');
    expect(camera).toHaveAttribute('capture', 'environment');
    expect(camera.getAttribute('accept')).toContain('.heic');

    const photo = new File([new Uint8Array(10)], 'oficina.jpg', { type: 'image/jpeg' });
    await userEvent.upload(screen.getByTestId('space-photo-file'), photo);
    expect(props.onSelect).toHaveBeenCalledWith(photo);
  });

  it('cargando: barra de progreso con porcentaje', () => {
    setup({ status: 'uploading', loaded: 3, total: 4 });
    const bar = screen.getByRole('progressbar');
    expect(bar).toHaveAttribute('aria-valuenow', '75');
    expect(screen.getByText('Subiendo… 75%')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Subir foto/ })).not.toBeInTheDocument();
  });

  it('error de tipo: mensaje claro y sin "Reintentar"', () => {
    setup({ status: 'error', code: 'unsupported', stage: 'select', retryable: false });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Ese archivo no es una imagen. Sube una foto JPG, PNG o HEIC.',
    );
    expect(screen.queryByRole('button', { name: /Reintentar/ })).not.toBeInTheDocument();
  });

  it('error de red: "Reintentar" llama a onRetry', async () => {
    const props = setup({ status: 'error', code: 'network', stage: 'upload', retryable: true });
    await userEvent.click(screen.getByRole('button', { name: /Reintentar/ }));
    expect(props.onRetry).toHaveBeenCalled();
  });

  it('éxito: vista previa grande y "Cambiar foto"', async () => {
    const props = setup({
      status: 'success',
      photo: {
        id: '00000000-0000-4000-8000-0000000000f1',
        projectId: '00000000-0000-4000-8000-0000000000a1',
        contentType: 'image/jpeg',
        sizeBytes: 2 * 1024 * 1024,
        width: 2560,
        height: 1707,
        viewUrl: '/api/space-photos/file?token=t',
      },
    });
    expect(screen.getByRole('img', { name: /Vista previa/ })).toHaveAttribute(
      'src',
      '/api/space-photos/file?token=t',
    );
    expect(screen.getByText(/2560 × 1707 px · 2.0 MB/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Cambiar foto/ }));
    expect(props.onReset).toHaveBeenCalled();
  });
});
