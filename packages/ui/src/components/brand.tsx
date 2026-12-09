'use client';

import { APP_NAME, type Locale } from '@gocattalog/domain';
import { Languages } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId } from 'react';

import { useLocaleControl } from '../i18n';
import { cn } from '../lib/cn';
import { useTenantTheme } from '../theme/tenant-theme-provider';

export interface BrandLogoProps {
  className?: string;
}

/**
 * Logo del tenant (de --logo-url / branding.logoUrl). Sin logo muestra el nombre del tenant,
 * y sin tenant el del producto. Nunca hay un logo de cliente en el código.
 */
export function BrandLogo({ className }: BrandLogoProps) {
  const t = useTranslations('brand');
  const { branding, tenantName } = useTenantTheme();
  const name = tenantName ?? APP_NAME;
  if (branding.logoUrl) {
    return (
      // <img> y no next/image: el logo viene de un origen arbitrario configurado por el tenant.
      <img
        data-slot="brand-logo"
        src={branding.logoUrl}
        alt={t('logoAlt', { tenant: name })}
        className={cn('h-8 w-auto max-w-40 object-contain', className)}
      />
    );
  }
  return (
    <span
      data-slot="brand-logo"
      className={cn('text-lg font-semibold text-primary-text', className)}
    >
      {name}
    </span>
  );
}

/** Pie fijo de la plataforma: "Powered by Gocattalog". No es configurable por tenant. */
export function PoweredByFooter({ className }: { className?: string }) {
  const t = useTranslations('footer');
  return (
    <footer
      data-slot="powered-by"
      className={cn(
        'mt-auto border-t px-4 py-4 text-center text-xs text-muted-foreground sm:px-6',
        className,
      )}
    >
      {t('poweredBy', { product: APP_NAME })}
    </footer>
  );
}

/** Selector de idioma: cambia en vivo, sin recargar la página. */
export function LocaleSwitcher({ className }: { className?: string }) {
  const t = useTranslations();
  const { locale, locales, setLocale } = useLocaleControl();
  const id = useId();
  return (
    <div className={cn('inline-flex items-center gap-2', className)}>
      <label htmlFor={id} className="inline-flex items-center gap-1 text-sm text-muted-foreground">
        <Languages aria-hidden="true" className="size-4" />
        <span className="sr-only sm:not-sr-only">{t('common.language')}</span>
      </label>
      <select
        id={id}
        value={locale}
        onChange={(event) => {
          setLocale(event.target.value as Locale);
        }}
        className="h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        {locales.map((code) => (
          <option key={code} value={code} lang={code}>
            {t(`locale.${code}`)}
          </option>
        ))}
      </select>
    </div>
  );
}
