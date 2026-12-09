import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import {
  AuthProviderError,
  type AuthIdentity,
  type AuthProvider,
  type SignInResult,
  type SignUpResult,
} from './provider';

/** Subconjunto de supabase-js que usamos (permite probar el mapeo sin red). */
export type SupabaseAuthClient = Pick<
  SupabaseClient['auth'],
  'signUp' | 'signInWithPassword' | 'getUser' | 'resend'
>;
export type SupabaseAdminClient = Pick<SupabaseClient['auth']['admin'], 'signOut' | 'deleteUser'>;

interface SupabaseUserLike {
  id: string;
  email?: string;
  email_confirmed_at?: string | null;
  identities?: unknown[];
}

const toIdentity = (user: SupabaseUserLike): AuthIdentity => ({
  authUserId: user.id,
  email: (user.email ?? '').toLowerCase(),
  emailVerified: Boolean(user.email_confirmed_at),
});

export interface SupabaseProviderOptions {
  /**
   * Cliente con la anon key. Se crea uno POR LLAMADA: supabase-js guarda la sesión en el
   * cliente y un cliente compartido mezclaría sesiones de distintos usuarios.
   */
  anon: () => SupabaseAuthClient;
  /** Cliente admin (service role key). Solo servidor. */
  admin: SupabaseAdminClient;
  /** URL a la que lleva el enlace de verificación de correo. */
  emailRedirectTo?: string;
}

export function supabaseAuthProvider(options: SupabaseProviderOptions): AuthProvider {
  const redirect = options.emailRedirectTo ? { emailRedirectTo: options.emailRedirectTo } : {};

  return {
    async signUp(email, password): Promise<SignUpResult> {
      const { data, error } = await options.anon().signUp({ email, password, options: redirect });
      if (error) {
        if (error.code === 'user_already_exists' || error.code === 'email_exists') {
          return { status: 'exists' };
        }
        throw new AuthProviderError(error.code ?? 'signup_failed', error.message);
      }
      const user = data.user as SupabaseUserLike | null;
      // Con "Confirm email" activo, Supabase devuelve un usuario ofuscado sin identidades
      // cuando el correo ya estaba registrado (anti-enumeración).
      if (!user || (user.identities && user.identities.length === 0)) return { status: 'exists' };
      return { status: 'created', authUserId: user.id };
    },

    async signIn(email, password): Promise<SignInResult> {
      const { data, error } = await options.anon().signInWithPassword({ email, password });
      if (error) {
        if (error.code === 'email_not_confirmed')
          return { ok: false, reason: 'email_not_verified' };
        if (error.code === 'invalid_credentials' || error.status === 400) {
          return { ok: false, reason: 'invalid_credentials' };
        }
        throw new AuthProviderError(error.code ?? 'signin_failed', error.message);
      }
      const identity = toIdentity(data.user);
      if (!identity.emailVerified) return { ok: false, reason: 'email_not_verified' };
      return {
        ok: true,
        identity,
        session: {
          accessToken: data.session.access_token,
          refreshToken: data.session.refresh_token,
          expiresAt: data.session.expires_at ?? null,
        },
      };
    },

    async getIdentity(accessToken) {
      // getUser consulta a Supabase: un token de una sesión cerrada deja de valer al instante.
      const { data, error } = await options.anon().getUser(accessToken);
      if (error) return null;
      return toIdentity(data.user);
    },

    async signOut(accessToken) {
      const { error } = await options.admin.signOut(accessToken, 'local');
      if (error) throw new AuthProviderError(error.code ?? 'signout_failed', error.message);
    },

    async resendVerification(email) {
      // Silencioso a propósito: no revelar si el correo existe.
      await options.anon().resend({ type: 'signup', email, options: redirect });
    },

    async deleteUser(authUserId) {
      const { error } = await options.admin.deleteUser(authUserId);
      if (error) throw new AuthProviderError(error.code ?? 'delete_failed', error.message);
    },
  };
}

/** Provider real a partir de las variables de entorno (solo servidor). */
export function createSupabaseAuthProvider(env: {
  url: string;
  anonKey: string;
  serviceRoleKey: string;
  emailRedirectTo?: string;
}): AuthProvider {
  const auth = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };
  const admin = createClient(env.url, env.serviceRoleKey, { auth }).auth.admin;
  return supabaseAuthProvider({
    anon: () => createClient(env.url, env.anonKey, { auth }).auth,
    admin,
    emailRedirectTo: env.emailRedirectTo,
  });
}
