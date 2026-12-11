'use client';

import { masonryRowSpan } from '@gocattalog/domain';
import { cn } from '@gocattalog/ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';

const ROW_PX = 8;
const GAP_PX = 16;

/**
 * Masonry tipo Pinterest con CSS grid: columnas que se ajustan al ancho y filas de 8 px; cada
 * tarjeta ocupa las filas que mide su contenido. El orden del DOM (= orden de los pines) se
 * mantiene, así que el foco con teclado y los botones ↑/↓ siguen el orden visual por filas.
 */
export function MasonryGrid({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <ul
      className={cn('grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-x-4', className)}
      style={{ gridAutoRows: `${String(ROW_PX)}px`, rowGap: `${String(GAP_PX)}px` }}
      data-testid="masonry-grid"
    >
      {children}
    </ul>
  );
}

/** Celda de la cuadrícula: estima su alto por la proporción y luego lo mide de verdad. */
export function MasonryItem({
  width,
  height,
  children,
  className,
  ...rest
}: {
  width?: number | null;
  height?: number | null;
  children: ReactNode;
  className?: string;
} & Omit<React.ComponentProps<'li'>, 'children' | 'className'>) {
  const inner = useRef<HTMLDivElement>(null);
  const [span, setSpan] = useState(() =>
    masonryRowSpan(width, height, { columnPx: 220, rowUnitPx: ROW_PX, gapPx: GAP_PX, extraPx: 56 }),
  );
  useEffect(() => {
    const el = inner.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const h = el.getBoundingClientRect().height;
      if (h > 0) setSpan(Math.max(1, Math.ceil((h + GAP_PX) / (ROW_PX + GAP_PX))));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => {
      observer.disconnect();
    };
  }, []);
  return (
    <li className={className} style={{ gridRowEnd: `span ${String(span)}` }} {...rest}>
      <div ref={inner}>{children}</div>
    </li>
  );
}
