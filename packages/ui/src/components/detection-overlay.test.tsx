import type { DetectedOfficeObject } from '@gocattalog/domain';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import es from '../i18n/messages/es.json';
import { CATEGORY_COLORS, DetectionOverlay } from './detection-overlay';

const OBJECTS: DetectedOfficeObject[] = [
  {
    id: 'ai-1',
    label: 'task chair',
    category: 'task_seating',
    confidence: 0.94,
    box: { x: 0.1, y: 0.5, width: 0.2, height: 0.3 },
    source: 'ai',
  },
  {
    id: 'ai-2',
    label: 'benching system',
    category: 'benching',
    confidence: 0.81,
    box: { x: 0.5, y: 0.4, width: 0.4, height: 0.3 },
    source: 'ai',
  },
  {
    id: 'm-1',
    label: 'storage',
    category: 'storage',
    confidence: null,
    box: { x: 0.8, y: 0.1, width: 0.16, height: 0.16 },
    source: 'manual',
  },
];

const describeObject = (o: DetectedOfficeObject) =>
  o.confidence === null ? `${o.label} · manual` : `${o.label} · ${Math.round(o.confidence * 100)}%`;

function Harness(props: {
  analyzing?: boolean;
  adding?: boolean;
  onPlace?: (x: number, y: number) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <NextIntlClientProvider locale="es" messages={es}>
      <DetectionOverlay
        src="/foto.jpg"
        alt="Foto"
        objects={OBJECTS}
        selectedId={selected}
        onSelect={setSelected}
        describe={describeObject}
        {...props}
      />
    </NextIntlClientProvider>
  );
}

describe('DetectionOverlay', () => {
  it('un punto por objeto, en el centro de su caja, con color por categoría', () => {
    render(<Harness />);
    const points = screen.getAllByTestId('detection-point');
    expect(points).toHaveLength(3);
    const wrapper = points[0]?.parentElement;
    expect(wrapper?.style.left).toBe('20%');
    expect(wrapper?.style.top).toBe('65%');
    expect(points[0]).toHaveStyle({ backgroundColor: CATEGORY_COLORS.task_seating });
    expect(points[1]).toHaveStyle({ backgroundColor: CATEGORY_COLORS.benching });
    expect(points[0]).toHaveTextContent('1');
    expect(points[2]).toHaveAttribute('data-source', 'manual');
    expect(screen.getByRole('button', { name: 'Punto 1: task chair · 94%' })).toBeInTheDocument();
  });

  it('clic en un punto: resalta el objeto (contorno + máscara) y muestra el badge', async () => {
    render(<Harness />);
    expect(screen.queryByTestId('detection-highlight')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /Punto 1/ }));
    const highlight = screen.getByTestId('detection-highlight');
    expect(highlight.style.left).toBe('10%');
    expect(highlight.style.width).toBe('20%');
    expect(highlight.style.boxShadow).toContain('9999px');
    expect(screen.getByTestId('detection-badge')).toHaveTextContent('task chair · 94%');
    expect(screen.getByRole('button', { name: /Punto 1/ })).toHaveAttribute('aria-pressed', 'true');

    // Otro punto cambia la selección; Esc la quita.
    await userEvent.click(screen.getByRole('button', { name: /Punto 2/ }));
    expect(screen.getByTestId('detection-badge')).toHaveTextContent('benching system · 81%');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByTestId('detection-highlight')).toBeNull();
  });

  it('"Añadir punto": el clic en la foto entrega coordenadas 0–1', () => {
    const onPlace = vi.fn();
    render(<Harness adding onPlace={onPlace} />);
    const frame = document.querySelector<HTMLElement>('[data-slot=detection-overlay]');
    if (!frame) throw new Error('sin overlay');
    frame.getBoundingClientRect = () =>
      ({ left: 100, top: 50, width: 400, height: 300, right: 500, bottom: 350 }) as DOMRect;
    fireEvent.click(frame, { clientX: 300, clientY: 125 });
    expect(onPlace).toHaveBeenCalledWith(0.5, 0.25);
    expect(screen.getByText('Haz clic en la foto donde está el mueble')).toBeInTheDocument();
    expect(frame).toHaveAttribute('data-state', 'adding');
  });

  it('analizando: skeleton + "Analizando espacio…" y sin puntos', () => {
    render(<Harness analyzing />);
    expect(screen.getByTestId('detection-analyzing')).toHaveTextContent('Analizando espacio…');
    expect(screen.queryAllByTestId('detection-point')).toHaveLength(0);
  });
});
