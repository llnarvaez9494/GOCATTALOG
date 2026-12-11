import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { BeforeAfter } from './before-after';

describe('BeforeAfter', () => {
  it('el divisor recorta "Después" y se mueve con el control (teclado o arrastre)', () => {
    render(
      <BeforeAfter
        beforeSrc="/before.png"
        afterSrc="/after.png"
        beforeLabel="Antes"
        afterLabel="Después"
        sliderLabel="Comparar"
        initial={30}
      />,
    );
    const after = screen.getByTestId('before-after-after');
    expect(after).toHaveStyle({ clipPath: 'inset(0 0 0 30%)' });
    const slider = screen.getByRole('slider', { name: 'Comparar' });
    expect(slider).toHaveAttribute('aria-valuetext', 'Antes 30% · Después 70%');
    fireEvent.change(slider, { target: { value: '75' } });
    expect(after).toHaveStyle({ clipPath: 'inset(0 0 0 75%)' });
    expect(screen.getByText('Antes')).toBeInTheDocument();
    expect(screen.getByText('Después')).toBeInTheDocument();
  });
});
