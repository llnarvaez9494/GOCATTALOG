'use client';

import { CircleAlert, Inbox, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

import { cn } from '../lib/cn';
import { Button } from './button';

interface StateProps {
  /** Por defecto, el texto genérico traducido. */
  title?: ReactNode;
  description?: ReactNode;
  icon?: LucideIcon;
  /** Acción principal (p. ej. un <Button>). */
  action?: ReactNode;
  className?: string;
}

function StateLayout({
  icon: Icon,
  title,
  description,
  action,
  className,
  tone,
  role,
}: Required<Pick<StateProps, 'icon'>> &
  Omit<StateProps, 'icon'> & { tone: 'muted' | 'danger'; role?: 'alert' }) {
  return (
    <div
      role={role}
      className={cn(
        'flex flex-col items-center gap-3 rounded-lg border border-dashed px-4 py-10 text-center sm:py-14',
        className,
      )}
    >
      <span
        className={cn(
          'flex size-12 items-center justify-center rounded-full',
          tone === 'danger' ? 'bg-danger text-danger-foreground' : 'bg-muted text-muted-foreground',
        )}
      >
        <Icon aria-hidden="true" className="size-6" />
      </span>
      <div className="grid max-w-md gap-1">
        <p className="text-base font-semibold">{title}</p>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {action}
    </div>
  );
}

export function EmptyState({ title, description, icon = Inbox, action, className }: StateProps) {
  const t = useTranslations('emptyState');
  return (
    <StateLayout
      tone="muted"
      icon={icon}
      title={title ?? t('title')}
      description={description ?? t('description')}
      action={action}
      className={className}
    />
  );
}

export interface ErrorStateProps extends StateProps {
  /** Si se pasa, muestra el botón "Reintentar". */
  onRetry?: () => void;
}

export function ErrorState({
  title,
  description,
  icon = CircleAlert,
  action,
  onRetry,
  className,
}: ErrorStateProps) {
  const t = useTranslations();
  return (
    <StateLayout
      tone="danger"
      role="alert"
      icon={icon}
      title={title ?? t('errorState.title')}
      description={description ?? t('errorState.description')}
      action={
        action ??
        (onRetry ? (
          <Button variant="outline" onClick={onRetry}>
            {t('common.retry')}
          </Button>
        ) : null)
      }
      className={className}
    />
  );
}
