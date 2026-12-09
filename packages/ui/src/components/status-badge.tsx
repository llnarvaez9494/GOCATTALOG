'use client';

import type {
  AssetStatusCode,
  CertificationCode,
  CertificationStatusCode,
  ProductStatusCode,
  StockStatusCode,
} from '@gocattalog/domain';
import {
  Archive,
  BadgeCheck,
  Ban,
  CircleCheck,
  CircleDashed,
  Clock,
  Factory,
  FileCheck,
  FilePen,
  Hourglass,
  Truck,
  type LucideIcon,
} from 'lucide-react';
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

export interface PendingBadgeProps {
  /** `short` = solo "Pendiente" (tablas); por defecto "Pendiente / solicitar al fabricante". */
  short?: boolean;
  className?: string;
}

/**
 * Estado explícito de un dato vacío: "Pendiente / solicitar al fabricante". Un campo sin
 * dato nunca se muestra como texto vacío.
 */
export function PendingBadge({ short = false, className }: PendingBadgeProps) {
  const t = useTranslations('pending');
  return (
    <Badge
      variant="muted"
      data-pending="true"
      className={cn('border border-dashed border-border', className)}
      title={t('label')}
    >
      <Hourglass aria-hidden="true" />
      {short ? t('short') : t('label')}
    </Badge>
  );
}

const PRODUCT_STATUS_STYLE: Record<
  ProductStatusCode,
  { variant: BadgeProps['variant']; icon: LucideIcon }
> = {
  draft: { variant: 'muted', icon: FilePen },
  active: { variant: 'success', icon: CircleCheck },
  discontinued: { variant: 'outline', icon: Archive },
};

/** Estado de publicación del producto (borrador / activo / archivado). */
export function ProductStatusBadge({
  status,
  className,
}: {
  status: ProductStatusCode;
  className?: string;
}) {
  const t = useTranslations('productStatus');
  const { variant, icon: Icon } = PRODUCT_STATUS_STYLE[status];
  return (
    <Badge variant={variant} data-product-status={status} className={className}>
      <Icon aria-hidden="true" />
      {t(status)}
    </Badge>
  );
}

/** Estado de un archivo del producto (disponible / pendiente). */
export function AssetStatusBadge({
  status,
  className,
}: {
  status: AssetStatusCode;
  className?: string;
}) {
  const t = useTranslations('assetStatus');
  const Icon = status === 'available' ? FileCheck : CircleDashed;
  return (
    <Badge
      variant={status === 'available' ? 'success' : 'muted'}
      data-asset-status={status}
      className={cn(status === 'pending' && 'border border-dashed border-border', className)}
    >
      <Icon aria-hidden="true" />
      {t(status)}
    </Badge>
  );
}
