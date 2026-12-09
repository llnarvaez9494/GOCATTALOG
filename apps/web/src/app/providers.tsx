'use client';

import type { Locale } from '@gocattalog/domain';
import { I18nProvider, PoweredByFooter, TenantThemeProvider, ToastProvider } from '@gocattalog/ui';
import type { ReactNode } from 'react';

/**
 * Providers globales: idioma (cambia sin recargar), tema por defecto y toasts. El pie
 * "Powered by Gocattalog" es fijo de la plataforma: lo pone el layout, no cada pantalla.
 * Las pantallas de un tenant envuelven su contenido en otro <TenantThemeProvider> con el
 * branding de ese tenant (tRPC `tenant.branding`).
 */
export function Providers({ locale, children }: { locale: Locale; children: ReactNode }) {
  return (
    <I18nProvider initialLocale={locale}>
      <TenantThemeProvider className="flex min-h-dvh flex-col">
        <ToastProvider>
          <div className="flex-1">{children}</div>
          <PoweredByFooter />
        </ToastProvider>
      </TenantThemeProvider>
    </I18nProvider>
  );
}
