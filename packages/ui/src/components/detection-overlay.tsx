'use client';

import { Loader2, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, type CSSProperties, type MouseEvent } from 'react';

import type { DetectedOfficeObject, OfficeCategoryCode } from '@gocattalog/domain';

import { cn } from '../lib/cn';

/**
 * Color por categoría de oficina: puntos del mismo tipo comparten color y los de tipos
 * distintos se distinguen de un vistazo (además del número de cada punto).
 */
export const CATEGORY_COLORS: Record<OfficeCategoryCode, string> = {
  task_seating: 'oklch(0.55 0.22 262)',
  executive_seating: 'oklch(0.54 0.25 293)',
  guest_seating: 'oklch(0.6 0.12 222)',
  workstation: 'oklch(0.63 0.17 149)',
  benching: 'oklch(0.65 0.18 132)',
  meeting_table: 'oklch(0.65 0.21 42)',
  private_office_desk: 'oklch(0.55 0.15 50)',
  storage: 'oklch(0.45 0.04 257)',
  lounge: 'oklch(0.59 0.22 1)',
  acoustic: 'oklch(0.6 0.11 185)',
  accessory: 'oklch(0.68 0.15 76)',
};
const UNCATEGORIZED = 'oklch(0.55 0.02 264)';

export const colorForObject = (o: Pick<DetectedOfficeObject, 'category'>) =>
  o.category ? CATEGORY_COLORS[o.category] : UNCATEGORIZED;

export interface DetectionOverlayProps {
  src: string;
  alt: string;
  objects: readonly DetectedOfficeObject[];
  /** Punto resaltado (contorno + resto de la foto oscurecido) o null. */
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Texto del badge: "Silla operativa · 94%". */
  describe: (object: DetectedOfficeObject) => string;
  /** La IA está procesando: skeleton + "Analizando espacio…". */
  analyzing?: boolean;
  /** Modo "Añadir punto": el próximo clic en la foto coloca una caja (coordenadas 0–1). */
  adding?: boolean;
  onPlace?: (cx: number, cy: number) => void;
  className?: string;
}

const pct = (v: number) => `${(v * 100).toFixed(2)}%`;

/**
 * Foto del espacio con un punto por objeto detectado (Finder, Prompt 12). Reutilizable y
 * controlada: no llama a la IA ni guarda nada; la página le pasa los objetos y reacciona a
 * `onSelect` / `onPlace`. Accesible: cada punto es un botón con su etiqueta; Esc deselecciona.
 */
export function DetectionOverlay({
  src,
  alt,
  objects,
  selectedId,
  onSelect,
  describe,
  analyzing = false,
  adding = false,
  onPlace,
  className,
}: DetectionOverlayProps) {
  const t = useTranslations('finder.detection');
  const frame = useRef<HTMLDivElement>(null);
  const selected = objects.find((o) => o.id === selectedId) ?? null;

  useEffect(() => {
    if (!selectedId && !adding) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onSelect(null);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [selectedId, adding, onSelect]);

  const onFrameClick = (event: MouseEvent<HTMLDivElement>) => {
    if (analyzing) return;
    if (adding && onPlace && frame.current) {
      const rect = frame.current.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const cx = Math.min(Math.max((event.clientX - rect.left) / rect.width, 0), 1);
      const cy = Math.min(Math.max((event.clientY - rect.top) / rect.height, 0), 1);
      onPlace(cx, cy);
      return;
    }
    onSelect(null);
  };

  return (
    <div
      ref={frame}
      data-slot="detection-overlay"
      data-state={analyzing ? 'analyzing' : adding ? 'adding' : 'ready'}
      className={cn(
        'relative isolate overflow-hidden rounded-lg border bg-muted',
        adding && 'cursor-crosshair ring-2 ring-primary ring-offset-2',
        className,
      )}
      onClick={onFrameClick}
    >
      <img src={src} alt={alt} className="block h-auto w-full select-none" draggable={false} />

      {selected && !analyzing ? (
        <div
          data-testid="detection-highlight"
          aria-hidden
          className="pointer-events-none absolute rounded-md border-2 bg-white/10 transition-all"
          style={{
            left: pct(selected.box.x),
            top: pct(selected.box.y),
            width: pct(selected.box.width),
            height: pct(selected.box.height),
            borderColor: colorForObject(selected),
            // Máscara: oscurece todo lo que NO es el objeto.
            boxShadow: '0 0 0 9999px rgb(0 0 0 / 0.45)',
          }}
        />
      ) : null}

      {!analyzing
        ? objects.map((object, index) => {
            const isSelected = object.id === selectedId;
            const color = colorForObject(object);
            const label = describe(object);
            const style: CSSProperties = {
              left: pct(object.box.x + object.box.width / 2),
              top: pct(object.box.y + object.box.height / 2),
              backgroundColor: color,
            };
            return (
              <div
                key={object.id}
                className={cn(
                  'group absolute -translate-x-1/2 -translate-y-1/2',
                  isSelected && 'z-10',
                )}
                style={{ left: style.left, top: style.top }}
              >
                <button
                  type="button"
                  data-testid="detection-point"
                  data-object-id={object.id}
                  data-source={object.source}
                  aria-pressed={isSelected}
                  aria-label={t('pointLabel', { n: index + 1, label })}
                  disabled={adding}
                  onClick={(event) => {
                    event.stopPropagation();
                    onSelect(isSelected ? null : object.id);
                  }}
                  className={cn(
                    'flex size-7 items-center justify-center rounded-full border-2 border-white text-xs font-semibold text-white shadow-md transition-transform',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black/40',
                    'hover:scale-110 disabled:cursor-crosshair disabled:hover:scale-100',
                    object.source === 'manual' && 'border-dashed',
                    isSelected && 'scale-125 ring-2 ring-white',
                  )}
                  style={{ backgroundColor: color }}
                >
                  {object.source === 'manual' ? (
                    <Plus className="size-3.5" aria-hidden />
                  ) : (
                    index + 1
                  )}
                </button>
                <span
                  role={isSelected ? 'status' : undefined}
                  data-testid={isSelected ? 'detection-badge' : undefined}
                  className={cn(
                    'pointer-events-none absolute bottom-full left-1/2 mb-2 -translate-x-1/2 whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium text-white shadow-lg',
                    isSelected ? 'block' : 'hidden group-hover:block group-focus-within:block',
                  )}
                  style={{ backgroundColor: color }}
                >
                  {label}
                </span>
              </div>
            );
          })
        : null}

      {analyzing ? (
        <div
          role="status"
          aria-live="polite"
          data-testid="detection-analyzing"
          className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background/55 backdrop-blur-[1px]"
        >
          <div
            aria-hidden
            className="absolute inset-0 animate-pulse bg-gradient-to-br from-white/0 via-white/40 to-white/0"
          />
          <div aria-hidden className="absolute inset-x-6 top-6 grid grid-cols-3 gap-3 opacity-70">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-10 animate-pulse rounded-md bg-foreground/15" />
            ))}
          </div>
          <div className="relative flex items-center gap-2 rounded-full bg-background/90 px-4 py-2 text-sm font-medium shadow">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            {t('analyzing')}
          </div>
        </div>
      ) : null}

      {adding ? (
        <div className="pointer-events-none absolute inset-x-0 top-0 bg-primary/90 px-3 py-1.5 text-center text-xs font-medium text-primary-foreground">
          {t('placeHint')}
        </div>
      ) : null}
    </div>
  );
}
