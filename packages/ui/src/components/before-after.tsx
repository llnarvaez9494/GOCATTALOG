'use client';

import { useId, useState } from 'react';

import { cn } from '../lib/cn';

export interface BeforeAfterProps {
  beforeSrc: string;
  afterSrc: string;
  beforeLabel: string;
  afterLabel: string;
  /** Nombre accesible del control deslizante. */
  sliderLabel: string;
  /** Texto alternativo de cada imagen. */
  beforeAlt?: string;
  afterAlt?: string;
  /** Posición inicial del divisor, 0–100 (% desde la izquierda). */
  initial?: number;
  className?: string;
}

/**
 * Comparador "Antes y Después": las dos imágenes superpuestas y un divisor que se arrastra
 * (o se mueve con las flechas del teclado: es un `input type=range` nativo, accesible). A la
 * izquierda del divisor se ve "Antes"; a la derecha, "Después".
 */
export function BeforeAfter({
  beforeSrc,
  afterSrc,
  beforeLabel,
  afterLabel,
  sliderLabel,
  beforeAlt = '',
  afterAlt = '',
  initial = 50,
  className,
}: BeforeAfterProps) {
  const [pos, setPos] = useState(Math.min(100, Math.max(0, initial)));
  const id = useId();
  return (
    <div
      className={cn('relative w-full overflow-hidden rounded-lg bg-muted select-none', className)}
      data-testid="before-after"
    >
      <img src={beforeSrc} alt={beforeAlt} className="block w-full" draggable={false} />
      <img
        src={afterSrc}
        alt={afterAlt}
        className="absolute inset-0 block size-full object-cover"
        style={{ clipPath: `inset(0 0 0 ${String(pos)}%)` }}
        draggable={false}
        data-testid="before-after-after"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-background shadow-[0_0_0_1px_oklch(0_0_0/0.25)]"
        style={{ left: `${String(pos)}%` }}
      >
        <span className="absolute top-1/2 left-1/2 flex size-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border bg-background text-xs font-semibold shadow">
          ⇆
        </span>
      </div>
      <span className="pointer-events-none absolute top-2 left-2 rounded-full bg-background/90 px-2 py-0.5 text-xs font-medium">
        {beforeLabel}
      </span>
      <span className="pointer-events-none absolute top-2 right-2 rounded-full bg-background/90 px-2 py-0.5 text-xs font-medium">
        {afterLabel}
      </span>
      <label htmlFor={id} className="sr-only">
        {sliderLabel}
      </label>
      <input
        id={id}
        type="range"
        min={0}
        max={100}
        step={1}
        value={pos}
        aria-valuetext={`${beforeLabel} ${String(pos)}% · ${afterLabel} ${String(100 - pos)}%`}
        onChange={(e) => {
          setPos(Number(e.target.value));
        }}
        className="absolute inset-0 size-full cursor-ew-resize opacity-0 focus-visible:opacity-0"
        data-testid="before-after-slider"
      />
    </div>
  );
}
