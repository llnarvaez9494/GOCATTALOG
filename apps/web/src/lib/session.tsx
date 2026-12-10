'use client';

import type { Branding } from '@gocattalog/domain';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import { api, readToken, trpcErrorOf, writeToken } from './trpc';

type Me = Awaited<ReturnType<typeof api.auth.me.query>>;

export interface SessionState {
  status: 'loading' | 'anonymous' | 'authenticated';
  me: Me | null;
  /** Branding guardado del tenant del usuario (null sin tenant). */
  branding: Branding | null;
  /** Branding que se está editando (paso 1): se aplica a TODA la app sin guardar aún. */
  preview: Record<string, unknown> | null;
  signIn: (email: string, password: string) => Promise<Me>;
  signOut: () => Promise<void>;
  /** Vuelve a leer usuario, onboarding y branding (p. ej. tras guardar un paso). */
  refresh: () => Promise<Me | null>;
  setPreview: (branding: Record<string, unknown> | null) => void;
}

const SessionContext = createContext<SessionState | null>(null);

/**
 * Sesión del navegador: token en localStorage, usuario de `auth.me` y branding del tenant
 * de `tenant.branding`. El layout aplica ese branding con <TenantThemeProvider> en toda la app.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SessionState['status']>('loading');
  const [me, setMe] = useState<Me | null>(null);
  const [branding, setBranding] = useState<Branding | null>(null);
  const [preview, setPreview] = useState<Record<string, unknown> | null>(null);

  const refresh = useCallback(async (): Promise<Me | null> => {
    if (!readToken()) {
      setMe(null);
      setBranding(null);
      setStatus('anonymous');
      return null;
    }
    try {
      const current = await api.auth.me.query();
      const tenantBranding = current.tenant
        ? (await api.tenant.branding.query({ tenantId: current.tenant.id })).branding
        : null;
      setMe(current);
      setBranding(tenantBranding);
      setStatus('authenticated');
      return current;
    } catch (error) {
      if (trpcErrorOf(error).code === 'UNAUTHORIZED') writeToken(null);
      setMe(null);
      setBranding(null);
      setStatus('anonymous');
      return null;
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const result = await api.auth.signIn.mutate({ email, password });
      writeToken(result.session.accessToken);
      const current = await refresh();
      if (!current) throw new Error('NOT_AUTHENTICATED');
      return current;
    },
    [refresh],
  );

  const signOut = useCallback(async () => {
    await api.auth.logout.mutate().catch(() => undefined);
    writeToken(null);
    setPreview(null);
    setMe(null);
    setBranding(null);
    setStatus('anonymous');
  }, []);

  const value = useMemo<SessionState>(
    () => ({ status, me, branding, preview, signIn, signOut, refresh, setPreview }),
    [status, me, branding, preview, signIn, signOut, refresh],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionState {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession debe usarse dentro de <SessionProvider>');
  return session;
}

/** Adónde va un usuario tras iniciar sesión. */
export function homeFor(me: Me): string {
  const onboarding = me.tenant?.onboarding;
  if (onboarding && !onboarding.completed) return '/onboarding';
  if (me.user.role === 'manufacturer') return '/dashboard';
  if (me.user.role === 'dealer') return '/designers';
  if (me.user.role === 'designer') return '/links';
  return '/';
}
