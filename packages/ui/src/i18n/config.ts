/**
 * Configuración de i18n sin 'use client': la usan también los componentes de servidor (layout,
 * metadata). Un valor exportado desde un módulo 'use client' llega al servidor como referencia
 * de cliente, no como dato.
 */
import { DEFAULT_LOCALE, isLocale, type Locale } from '@gocattalog/domain';

import en from './messages/en.json';
import es from './messages/es.json';
import fr from './messages/fr.json';

export type Messages = typeof en;

/** Los tres catálogos se empaquetan juntos: cambiar de idioma no hace ninguna petición. */
export const MESSAGES: Record<Locale, Messages> = { en, fr, es };

/** Cookie que recuerda el idioma (la lee el servidor para el primer render). */
export const LOCALE_COOKIE = 'gc_locale';

export function resolveLocale(value: unknown): Locale {
  return isLocale(value) ? value : DEFAULT_LOCALE;
}
