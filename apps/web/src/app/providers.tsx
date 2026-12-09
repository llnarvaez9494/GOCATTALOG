'use client';

import type { Locale } from '@gocattalog/domain';
import { I18nProvider, PoweredByFooter, TenantThemeProvider, ToastProvider } from '@gocattalog/ui';
import type { ReactNode } from 'react';

import { SessionProvider, useSession } from '@/lib/session';

/**
 * Tema de toda la app: el branding del tenant del usuario (o el que está editando en el
 * paso 1 del onboarding, en vivo). Sin sesión, los tokens por defecto de Gocattalog.
 */
const NO_BRANDING = {};

function ThemedShell({ children }: { children: ReactNode }) {
  const { branding, preview, me } = useSession();
  return (
    <TenantThemeProvider
      branding={preview ?? branding ?? NO_BRANDING}
      tenantName={me?.tenant?.name ?? null}
      className="flex min-h-dvh flex-col"
    >
      <ToastProvider>
        <div className="flex-1">{children}</div>
        {/* Fijo de la plataforma: visible en todas las pantallas, con o sin tenant. */}
        <PoweredByFooter />
      </ToastProvider>
    </TenantThemeProvider>
  );
}

/** Providers globales: idioma (cambia sin recargar), sesión, tema del tenant y toasts. */
export function Providers({ locale, children }: { locale: Locale; children: ReactNode }) {
  return (
    <I18nProvider initialLocale={locale}>
      <SessionProvider>
        <ThemedShell>{children}</ThemedShell>
      </SessionProvider>
    </I18nProvider>
  );
}
