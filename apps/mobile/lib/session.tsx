import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

import { trpcMutation } from './api';

interface SessionValue {
  token: string | null;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => void;
}

const SessionContext = createContext<SessionValue | null>(null);

/**
 * Sesión en memoria (se pierde al cerrar la app). Guardarla en expo-secure-store queda en
 * los Production TODOs del README.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(null);
  const value = useMemo<SessionValue>(
    () => ({
      token,
      async signIn(email, password) {
        const data = await trpcMutation<{ session: { accessToken: string } }>(
          'auth.signIn',
          { email, password },
          null,
        );
        setToken(data.session.accessToken);
      },
      signOut() {
        setToken(null);
      },
    }),
    [token],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession fuera de SessionProvider');
  return value;
}
