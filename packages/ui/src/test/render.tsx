import type { Locale } from '@gocattalog/domain';
import { render, type RenderOptions } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';

import { ToastProvider } from '../components/toast';
import { I18nProvider } from '../i18n';
import { TenantThemeProvider } from '../theme/tenant-theme-provider';

interface Options extends Omit<RenderOptions, 'wrapper'> {
  locale?: Locale;
  branding?: unknown;
  tenantName?: string | null;
}

/** Renderiza con los providers reales (i18n, tema del tenant, toasts). */
export function renderUi(
  ui: ReactElement,
  { locale = 'en', branding, tenantName = null, ...options }: Options = {},
) {
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <I18nProvider initialLocale={locale}>
      <TenantThemeProvider branding={branding} tenantName={tenantName}>
        <ToastProvider>{children}</ToastProvider>
      </TenantThemeProvider>
    </I18nProvider>
  );
  return render(ui, { wrapper: Wrapper, ...options });
}
