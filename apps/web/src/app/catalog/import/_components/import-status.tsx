'use client';

import { Badge } from '@gocattalog/ui';
import { useTranslations } from 'next-intl';

export type ImportStatus = 'processing' | 'ready' | 'failed';

export function ImportStatusBadge({ status }: { status: ImportStatus }) {
  const t = useTranslations('catalogImport.status');
  const variant = status === 'ready' ? 'success' : status === 'failed' ? 'danger' : 'info';
  return <Badge variant={variant}>{t(status)}</Badge>;
}

/** Barra de progreso accesible (0–100). */
export function ProgressBar({ value, label }: { value: number; label: string }) {
  return (
    <div className="grid gap-2">
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        className="h-2 w-full overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-500"
          style={{ width: `${String(Math.max(2, Math.min(100, value)))}%` }}
        />
      </div>
      <p className="text-sm text-muted-foreground">
        {label} · {value}%
      </p>
    </div>
  );
}
