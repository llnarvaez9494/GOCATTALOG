import { randomUUID } from 'node:crypto';

import type { AuthIdentity, AuthProvider, SignInResult, SignUpResult } from './provider';

interface FakeAccount {
  authUserId: string;
  email: string;
  password: string;
  verified: boolean;
}

/**
 * Proveedor de identidad en memoria para tests (imita a Supabase con "Confirm email"
 * activo). Nunca se usa en producción.
 */
export class FakeAuthProvider implements AuthProvider {
  readonly accounts = new Map<string, FakeAccount>();
  readonly tokens = new Map<string, string>();
  readonly verificationEmails: string[] = [];
  readonly deletedUsers: string[] = [];

  /** Crea una cuenta directamente (para usuarios del seed o fixtures). */
  addAccount(email: string, password: string, verified = true): string {
    const authUserId = randomUUID();
    this.accounts.set(email.toLowerCase(), {
      authUserId,
      email: email.toLowerCase(),
      password,
      verified,
    });
    return authUserId;
  }

  verify(email: string): void {
    const account = this.accounts.get(email.toLowerCase());
    if (account) account.verified = true;
  }

  /** Emite un token válido sin pasar por signIn (atajo para tests de guards). */
  tokenFor(email: string): string {
    const account = this.accounts.get(email.toLowerCase());
    if (!account) throw new Error(`Cuenta fake inexistente: ${email}`);
    const token = `tok_${randomUUID()}`;
    this.tokens.set(token, account.authUserId);
    return token;
  }

  signUp(email: string, password: string): Promise<SignUpResult> {
    if (this.accounts.has(email.toLowerCase())) return Promise.resolve({ status: 'exists' });
    const authUserId = this.addAccount(email, password, false);
    this.verificationEmails.push(email.toLowerCase());
    return Promise.resolve({ status: 'created', authUserId });
  }

  signIn(email: string, password: string): Promise<SignInResult> {
    const account = this.accounts.get(email.toLowerCase());
    if (!account || account.password !== password) {
      return Promise.resolve({ ok: false, reason: 'invalid_credentials' });
    }
    if (!account.verified) return Promise.resolve({ ok: false, reason: 'email_not_verified' });
    const accessToken = this.tokenFor(email);
    return Promise.resolve({
      ok: true,
      identity: this.identityOf(account),
      session: { accessToken, refreshToken: `ref_${accessToken}`, expiresAt: null },
    });
  }

  getIdentity(accessToken: string): Promise<AuthIdentity | null> {
    const authUserId = this.tokens.get(accessToken);
    const account = [...this.accounts.values()].find((a) => a.authUserId === authUserId);
    return Promise.resolve(account ? this.identityOf(account) : null);
  }

  signOut(accessToken: string): Promise<void> {
    this.tokens.delete(accessToken);
    return Promise.resolve();
  }

  resendVerification(email: string): Promise<void> {
    this.verificationEmails.push(email.toLowerCase());
    return Promise.resolve();
  }

  deleteUser(authUserId: string): Promise<void> {
    for (const [email, account] of this.accounts) {
      if (account.authUserId === authUserId) this.accounts.delete(email);
    }
    this.deletedUsers.push(authUserId);
    return Promise.resolve();
  }

  private identityOf(account: FakeAccount): AuthIdentity {
    return {
      authUserId: account.authUserId,
      email: account.email,
      emailVerified: account.verified,
    };
  }
}
