import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { renderUi } from '../test/render';
import { ImageUpload, validateImageFile } from './image-upload';

const png = (bytes = 1024, name = 'chair.png') =>
  new File([new Uint8Array(bytes)], name, { type: 'image/png' });

describe('ImageUpload (Finder)', () => {
  it('valida tipo y tamaño', () => {
    expect(validateImageFile(png(), 10)).toBeNull();
    expect(validateImageFile(new File(['x'], 'a.pdf', { type: 'application/pdf' }), 10)).toBe(
      'unsupported',
    );
    expect(validateImageFile(png(2 * 1024 * 1024), 1)).toBe('tooLarge');
  });

  it('elegir archivo: entrega el File y muestra el nombre', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderUi(<ImageUpload onChange={onChange} />);
    await user.upload(screen.getByLabelText('Choose file'), png());
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ name: 'chair.png' }));
    expect(screen.getByText('Selected: chair.png')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Remove image' }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it('el input de cámara usa capture (abre la cámara en móvil)', () => {
    renderUi(<ImageUpload onChange={vi.fn()} capture="environment" />);
    expect(screen.getByLabelText('Take photo')).toHaveAttribute('capture', 'environment');
  });

  it('archivo demasiado grande: alerta traducida y no entrega nada', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderUi(<ImageUpload onChange={onChange} maxSizeMb={1} />, { locale: 'fr' });
    await user.upload(screen.getByLabelText('Choisir un fichier'), png(2 * 1024 * 1024));
    expect(screen.getByRole('alert')).toHaveTextContent('L’image dépasse 1 Mo.');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('los botones visibles son alcanzables con Tab y tienen nombre', async () => {
    const user = userEvent.setup();
    renderUi(<ImageUpload onChange={vi.fn()} />);
    await user.tab();
    expect(screen.getByRole('button', { name: 'Choose file' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Take photo' })).toHaveFocus();
    expect(screen.getByRole('group', { name: 'Product image' })).toBeInTheDocument();
  });
});
