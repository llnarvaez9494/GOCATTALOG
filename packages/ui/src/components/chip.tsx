'use client';

import { Sparkles, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

import { cn } from '../lib/cn';

export interface ChipProps {
  label: string;
  /** Atributo detectado automáticamente (p. ej. por el Finder a partir de una foto). */
  detected?: boolean;
  /** Chip conmutable (filtro): se anuncia como botón con aria-pressed. */
  selected?: boolean;
  onSelectedChange?: (selected: boolean) => void;
  /** Muestra el botón de quitar. */
  onRemove?: () => void;
  icon?: ReactNode;
  className?: string;
}

const base =
  'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm whitespace-nowrap transition-colors';

/** Chip de atributo detectado / filtro. Todo se maneja con teclado (Tab, Enter, Espacio). */
export function Chip({
  label,
  detected = false,
  selected,
  onSelectedChange,
  onRemove,
  icon,
  className,
}: ChipProps) {
  const t = useTranslations('chip');
  const toggleable = onSelectedChange !== undefined;
  const leading =
    icon ??
    (detected ? <Sparkles aria-hidden="true" className="size-3.5 text-accent-text" /> : null);
  const tone = selected
    ? 'border-primary bg-primary text-primary-foreground'
    : 'border-border bg-background text-foreground';

  const content = (
    <>
      {leading}
      <span>{label}</span>
      {detected ? (
        <span className="sr-only">
          {', '}
          {t('detected')}
        </span>
      ) : null}
    </>
  );

  return (
    <span data-slot="chip" className={cn('inline-flex items-center gap-1', className)}>
      {toggleable ? (
        <button
          type="button"
          aria-pressed={selected ?? false}
          onClick={() => {
            onSelectedChange(!selected);
          }}
          className={cn(
            base,
            tone,
            'hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring',
            selected && 'hover:bg-primary/90',
          )}
        >
          {content}
        </button>
      ) : (
        <span className={cn(base, tone)}>{content}</span>
      )}
      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          aria-label={t('remove', { label })}
          className="flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
        >
          <X aria-hidden="true" className="size-3.5" />
        </button>
      ) : null}
    </span>
  );
}
