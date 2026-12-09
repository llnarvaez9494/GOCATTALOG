'use client';

import { useTranslations } from 'next-intl';
import type { ComponentProps } from 'react';

import { cn } from '../lib/cn';

/** Bloque de carga. Decorativo: el lector de pantalla oye "Cargando…" una sola vez. */
export function Skeleton({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn('animate-pulse rounded-md bg-muted', className)}
      {...props}
    />
  );
}

/** Contenedor de skeletons con anuncio accesible. */
export function SkeletonGroup({ className, children, ...props }: ComponentProps<'div'>) {
  const t = useTranslations('common');
  return (
    <div role="status" aria-live="polite" className={cn('grid gap-2', className)} {...props}>
      <span className="sr-only">{t('loading')}</span>
      {children}
    </div>
  );
}
