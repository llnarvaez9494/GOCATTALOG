'use client';

import type {
  CertificationCode,
  CertificationStatusCode,
  StockStatusCode,
} from '@gocattalog/domain';
import { BadgeCheck, Clock, Truck, CircleCheck, Factory, Ban, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { cn } from '../lib/cn';
import { Badge, type BadgeProps } from './badge';

const STOCK_STYLE: Record<StockStatusCode, { variant: BadgeProps['variant']; icon: LucideIcon }> = {
  in_stock: { variant: 'success', icon: CircleCheck },
  made_to_order: { variant: 'warning', icon: Factory },
  quick_ship: { variant: 'info', icon: Truck },
  backorder: { variant: 'warning', icon: Clock },
  discontinued: { variant: 'muted', icon: Ban },
};

export interface StatusBadgeProps {
  status: StockStatusCode;
  className?: string;
}

/**
 * Disponibilidad: In Stock (verde), Made to Order (ámbar), Quick-ship (azul). El color nunca
 * es la única señal: siempre lleva icono y texto traducido.
 */
export function StatusBadge({ status, className }: StatusBadgeProps) {
  const t = useTranslations('stockStatus');
  const { variant, icon: Icon } = STOCK_STYLE[status];
  return (
    <Badge variant={variant} data-status={status} className={className}>
      <Icon aria-hidden="true" />
      {t(status)}
    </Badge>
  );
}

export interface CertificationBadgeProps {
  code: CertificationCode;
  status?: CertificationStatusCode;
  /** Etiqueta de la base para códigos nuevos sin traducción. */
  fallbackLabel?: string;
  className?: string;
}

/** Certificación con su estado (certificado / en trámite / no aplica). */
export function CertificationBadge({
  code,
  status = 'certified',
  fallbackLabel,
  className,
}: CertificationBadgeProps) {
  const t = useTranslations();
  const label = t.has(`certification.${code}`)
    ? t(`certification.${code}`)
    : (fallbackLabel ?? code);
  const certified = status === 'certified';
  const Icon = certified ? BadgeCheck : Clock;
  return (
    <Badge
      variant={certified ? 'outline' : 'muted'}
      data-certification={code}
      data-certification-status={status}
      className={cn(!certified && 'border border-dashed border-border', className)}
    >
      <Icon aria-hidden="true" className={cn(certified && 'text-primary-text')} />
      <span>{label}</span>
      <span className="sr-only">
        {' — '}
        {t(`certificationStatus.${status}`)}
      </span>
      {!certified ? (
        <span aria-hidden="true" className="text-muted-foreground">
          {' · '}
          {t(`certificationStatus.${status}`)}
        </span>
      ) : null}
    </Badge>
  );
}
