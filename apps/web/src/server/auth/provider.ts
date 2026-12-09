/**
 * Contrato con el proveedor de identidad (Supabase Auth en producción, uno falso en tests).
 * El proveedor solo responde "quién es" y "¿verificó su correo?": el ROL y el TENANT salen
 * siempre de nuestra tabla `users`, nunca del token.
 */

export interface AuthIdentity {
  authUserId: string;
  email: string;
  emailVerified: boolean;
}

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  /** Epoch en segundos, si el proveedor lo informa. */
  expiresAt: number | null;
}

export type SignUpResult = { status: 'created'; authUserId: string } | { status: 'exists' };

export type SignInResult =
  | { ok: true; identity: AuthIdentity; session: AuthSession }
  | { ok: false; reason: 'invalid_credentials' | 'email_not_verified' };

export interface AuthProvider {
  /** Crea la cuenta y dispara el correo de verificación. Nunca revela si el email existía. */
  signUp(email: string, password: string): Promise<SignUpResult>;
  signIn(email: string, password: string): Promise<SignInResult>;
  /** Valida el access token contra el proveedor (incluye sesiones revocadas). */
  getIdentity(accessToken: string): Promise<AuthIdentity | null>;
  /** Revoca la sesión de ese token. */
  signOut(accessToken: string): Promise<void>;
  /** Reenvía el correo de verificación (silencioso si el email no existe). */
  resendVerification(email: string): Promise<void>;
  /** Compensación: borra una cuenta recién creada si falló el alta en nuestra base. */
  deleteUser(authUserId: string): Promise<void>;
}

export class AuthProviderError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AuthProviderError';
  }
}
