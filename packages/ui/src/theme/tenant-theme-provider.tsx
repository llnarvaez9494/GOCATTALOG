'use client';

import {
  brandingToCssVars,
  parseBranding,
  type Branding,
  type ThemeCssVars,
} from '@gocattalog/domain';
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import { cn } from '../lib/cn';

export interface TenantTheme {
  /** Branding ya validado (campos inválidos descartados). */
  branding: Branding;
  /** Nombre visible del tenant (texto alternativo del logo). Null = sin tenant. */
  tenantName: string | null;
  /** Variables CSS aplicadas. */
  cssVars: ThemeCssVars;
  /** Reemplaza el branding en runtime (p. ej. tras guardarlo en la base). */
  setBranding: (branding: unknown) => void;
  status: 'idle' | 'loading' | 'ready' | 'error';
}

const TenantThemeContext = createContext<TenantTheme | null>(null);

export interface TenantThemeProviderProps {
  /** `branding_json` del tenant tal cual viene de la base (se valida aquí). */
  branding?: unknown;
  /** Alternativa: función que trae el branding (fetch/tRPC). Se llama al montar. */
  fetchBranding?: () => Promise<unknown>;
  tenantName?: string | null;
  /**
   * Además del contenedor, aplica las variables en <html>: los portales (Dialog, Select, Toast)
   * se montan en <body>, fuera del contenedor, y también deben llevar la marca del tenant.
   */
  applyToDocument?: boolean;
  className?: string;
  children: ReactNode;
}

// useLayoutEffect avisa en el servidor; allí no hay DOM que tocar.
const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/**
 * Inyecta el branding del tenant como variables CSS en runtime. Los componentes no saben de
 * qué cliente son: solo leen tokens (--color-primary, --font-family, --logo-url…).
 */
export function TenantThemeProvider({
  branding: brandingProp,
  fetchBranding,
  tenantName = null,
  applyToDocument = true,
  className,
  children,
}: TenantThemeProviderProps) {
  const [raw, setRaw] = useState<unknown>(brandingProp ?? {});
  const [status, setStatus] = useState<TenantTheme['status']>(fetchBranding ? 'loading' : 'ready');

  // El prop manda: si el servidor/la base entrega un branding nuevo, se aplica.
  useEffect(() => {
    if (brandingProp !== undefined) setRaw(brandingProp);
  }, [brandingProp]);

  useEffect(() => {
    if (!fetchBranding) return;
    let cancelled = false;
    setStatus('loading');
    fetchBranding().then(
      (value) => {
        if (cancelled) return;
        setRaw(value);
        setStatus('ready');
      },
      () => {
        // Sin branding se queda con los tokens por defecto: la interfaz nunca se rompe.
        if (!cancelled) setStatus('error');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [fetchBranding]);

  const branding = useMemo(() => parseBranding(raw), [raw]);
  const cssVars = useMemo(() => brandingToCssVars(branding), [branding]);

  useIsomorphicLayoutEffect(() => {
    if (!applyToDocument) return;
    const root = document.documentElement;
    const entries = Object.entries(cssVars);
    for (const [name, value] of entries) root.style.setProperty(name, value);
    return () => {
      for (const [name] of entries) root.style.removeProperty(name);
    };
  }, [cssVars, applyToDocument]);

  const value = useMemo<TenantTheme>(
    () => ({ branding, tenantName, cssVars, setBranding: setRaw, status }),
    [branding, tenantName, cssVars, status],
  );

  return (
    <TenantThemeContext.Provider value={value}>
      <div
        data-gc-theme=""
        style={cssVars}
        className={cn('bg-background font-sans text-foreground', className)}
      >
        {children}
      </div>
    </TenantThemeContext.Provider>
  );
}

/** Tema del tenant actual. Fuera del provider devuelve el tema por defecto. */
export function useTenantTheme(): TenantTheme {
  return (
    useContext(TenantThemeContext) ?? {
      branding: {},
      tenantName: null,
      cssVars: {},
      setBranding: () => undefined,
      status: 'ready',
    }
  );
}
