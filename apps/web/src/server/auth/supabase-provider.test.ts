import { describe, expect, it, vi } from 'vitest';

import {
  supabaseAuthProvider,
  type SupabaseAdminClient,
  type SupabaseAuthClient,
} from './supabase-provider';

/**
 * Mapeo de respuestas de Supabase Auth a nuestro contrato, sin red: los clientes se
 * reemplazan por dobles con la misma forma que supabase-js.
 */
const err = (code: string, status = 400) => ({ code, status, message: code });

function setup(anon: Partial<Record<keyof SupabaseAuthClient, unknown>>, admin = {}) {
  const provider = supabaseAuthProvider({
    anon: () => anon as unknown as SupabaseAuthClient,
    admin: admin as unknown as SupabaseAdminClient,
    emailRedirectTo: 'https://app.example.com/auth/callback',
  });
  return provider;
}

describe('supabaseAuthProvider', () => {
  it('signUp: usuario nuevo → created, con el redirect de verificación', async () => {
    const signUp = vi.fn().mockResolvedValue({
      data: { user: { id: 'u1', email: 'a@b.com', identities: [{}] } },
      error: null,
    });
    const res = await setup({ signUp }).signUp('a@b.com', 'pw');
    expect(res).toEqual({ status: 'created', authUserId: 'u1' });
    expect(signUp).toHaveBeenCalledWith({
      email: 'a@b.com',
      password: 'pw',
      options: { emailRedirectTo: 'https://app.example.com/auth/callback' },
    });
  });

  it('signUp: correo existente (usuario ofuscado sin identidades) → exists', async () => {
    const signUp = vi
      .fn()
      .mockResolvedValue({ data: { user: { id: 'x', identities: [] } }, error: null });
    expect(await setup({ signUp }).signUp('a@b.com', 'pw')).toEqual({ status: 'exists' });
  });

  it('signIn: mapea credenciales inválidas y correo sin confirmar', async () => {
    const bad = vi.fn().mockResolvedValue({ data: {}, error: err('invalid_credentials') });
    expect(await setup({ signInWithPassword: bad }).signIn('a@b.com', 'pw')).toEqual({
      ok: false,
      reason: 'invalid_credentials',
    });
    const unconfirmed = vi.fn().mockResolvedValue({ data: {}, error: err('email_not_confirmed') });
    expect(await setup({ signInWithPassword: unconfirmed }).signIn('a@b.com', 'pw')).toEqual({
      ok: false,
      reason: 'email_not_verified',
    });
  });

  it('signIn: éxito devuelve identidad verificada y tokens', async () => {
    const signInWithPassword = vi.fn().mockResolvedValue({
      data: {
        user: { id: 'u1', email: 'A@B.com', email_confirmed_at: '2026-01-01T00:00:00Z' },
        session: { access_token: 'at', refresh_token: 'rt', expires_at: 123 },
      },
      error: null,
    });
    expect(await setup({ signInWithPassword }).signIn('a@b.com', 'pw')).toEqual({
      ok: true,
      identity: { authUserId: 'u1', email: 'a@b.com', emailVerified: true },
      session: { accessToken: 'at', refreshToken: 'rt', expiresAt: 123 },
    });
  });

  it('getIdentity: token rechazado por Supabase → null', async () => {
    const getUser = vi.fn().mockResolvedValue({ data: { user: null }, error: err('bad_jwt', 401) });
    expect(await setup({ getUser }).getIdentity('tok')).toBeNull();
    expect(getUser).toHaveBeenCalledWith('tok');
  });

  it('signOut revoca solo la sesión de ese token (scope local)', async () => {
    const signOut = vi.fn().mockResolvedValue({ data: null, error: null });
    await setup({}, { signOut }).signOut('tok');
    expect(signOut).toHaveBeenCalledWith('tok', 'local');
  });
});
