'use client';

import { LOCALES, type Locale } from '@gocattalog/domain';
import { NextIntlClientProvider, useLocale } from 'next-intl';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import { LOCALE_COOKIE, MESSAGES, resolveLocale } from './config';

interface LocaleControl {
  locale: Locale;
  locales: readonly Locale[];
  setLocale: (locale: Locale) => void;
}

const LocaleControlContext = createContext<LocaleControl | null>(null);

export interface I18nProviderProps {
  initialLocale: Locale;
  /** Zona horaria fija para que servidor y cliente formateen igual. */
  timeZone?: string;
  children: ReactNode;
}

/**
 * i18n con next-intl SIN recargar la página: el idioma vive en estado de React y los mensajes
 * de en/fr/es ya están en el bundle. Al cambiar, se re-renderiza el árbol con el nuevo catálogo,
 * se actualiza <html lang> y se guarda la elección en una cookie.
 */
export function I18nProvider({ initialLocale, timeZone = 'UTC', children }: I18nProviderProps) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(resolveLocale(next));
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=31536000; samesite=lax`;
  }, [locale]);

  const control = useMemo<LocaleControl>(
    () => ({ locale, locales: LOCALES, setLocale }),
    [locale, setLocale],
  );

  return (
    <LocaleControlContext.Provider value={control}>
      <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]} timeZone={timeZone}>
        {children}
      </NextIntlClientProvider>
    </LocaleControlContext.Provider>
  );
}

/** Idioma actual y función para cambiarlo (sin recarga). */
export function useLocaleControl(): LocaleControl {
  const control = useContext(LocaleControlContext);
  const fallback = useLocale();
  return (
    control ?? {
      locale: resolveLocale(fallback),
      locales: LOCALES,
      setLocale: () => undefined,
    }
  );
}
