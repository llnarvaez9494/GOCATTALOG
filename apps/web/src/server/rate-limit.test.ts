import { schema } from '@gocattalog/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AUTH_RATE_LIMITS, hitRateLimit, pruneExpiredRateLimits, rateLimitKey } from './rate-limit';
import {
  createHarness,
  expectTRPCError,
  PASSWORD,
  SEED_EMAILS,
  type Harness,
} from './testing/harness';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h.close();
});

const advance = (ms: number) => {
  h.clock.now = new Date(h.clock.now.getTime() + ms);
};

describe('hitRateLimit (ventana fija en Postgres)', () => {
  const rule = { name: 'test:unit', limit: 3, windowMs: 60_000 };

  it('cuenta, bloquea al pasar el límite y se reinicia con la ventana', async () => {
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await hitRateLimit(h.t.db, rule, 'k', h.clock.now));
    expect(results.map((r) => r.allowed)).toEqual([true, true, true, false]);
    expect(results[3]?.retryAfterSeconds).toBe(60);

    advance(60_000);
    expect((await hitRateLimit(h.t.db, rule, 'k', h.clock.now)).allowed).toBe(true);
  });

  it('guarda la clave hasheada (nunca el email ni la IP en claro)', async () => {
    await hitRateLimit(h.t.db, rule, 'Secreto@Example.com', h.clock.now);
    const rows = await h.t.db.select().from(schema.authRateLimits);
    expect(JSON.stringify(rows)).not.toMatch(/secreto/i);
    expect(rows.map((r) => r.key)).toContain(rateLimitKey(rule, 'secreto@example.com'));
  });

  it('concurrente: 10 intentos simultáneos no superan el límite', async () => {
    const burst = { name: 'test:burst', limit: 5, windowMs: 60_000 };
    const all = await Promise.all(
      Array.from({ length: 10 }, () => hitRateLimit(h.t.db, burst, 'same', h.clock.now)),
    );
    expect(all.filter((r) => r.allowed)).toHaveLength(5);
  });

  it('pruneExpiredRateLimits borra solo ventanas vencidas', async () => {
    advance(2 * 60 * 60_000);
    await hitRateLimit(h.t.db, rule, 'fresh', h.clock.now);
    await pruneExpiredRateLimits(h.t.db, h.clock.now);
    const rows = await h.t.db.select().from(schema.authRateLimits);
    expect(rows.map((r) => r.key)).toEqual([rateLimitKey(rule, 'fresh')]);
  });
});

describe('rate limiting en endpoints de auth', () => {
  it('auth.signIn: el 6º intento con el mismo correo en 15 min → TOO_MANY_REQUESTS', async () => {
    const limit = AUTH_RATE_LIMITS.signInPerEmail.limit;
    for (let i = 0; i < limit; i++) {
      // IP distinta en cada intento: el límite por correo actúa solo.
      await expectTRPCError(
        h.caller(null, `10.0.0.${String(i)}`).auth.signIn({
          email: SEED_EMAILS.manufacturer,
          password: 'clave-equivocada',
        }),
        'UNAUTHORIZED',
      );
    }
    // Ni siquiera la contraseña correcta pasa: el atacante no puede seguir probando.
    await expectTRPCError(
      h
        .caller(null, '10.0.0.99')
        .auth.signIn({ email: SEED_EMAILS.manufacturer, password: PASSWORD }),
      'TOO_MANY_REQUESTS',
      /RATE_LIMITED: reintenta en \d+ s/,
    );

    advance(AUTH_RATE_LIMITS.signInPerEmail.windowMs);
    const ok = await h.caller(null, '10.0.0.100').auth.signIn({
      email: SEED_EMAILS.manufacturer,
      password: PASSWORD,
    });
    expect(ok.user.role).toBe('manufacturer');
  });

  it('auth.signIn: límite por IP aunque cambie el correo (credential stuffing)', async () => {
    const ip = '172.16.0.1';
    const limit = AUTH_RATE_LIMITS.signInPerIp.limit;
    for (let i = 0; i < limit; i++) {
      await expectTRPCError(
        h
          .caller(null, ip)
          .auth.signIn({ email: `u${String(i)}@x.example.com`, password: 'clave-mala-123' }),
        'UNAUTHORIZED',
      );
    }
    await expectTRPCError(
      h.caller(null, ip).auth.signIn({ email: 'otro@x.example.com', password: 'clave-mala-123' }),
      'TOO_MANY_REQUESTS',
    );
  });

  it('auth.signUp: límite por IP', async () => {
    const ip = '172.16.0.2';
    for (let i = 0; i < AUTH_RATE_LIMITS.signUpPerIp.limit; i++) {
      await h.caller(null, ip).auth.signUp({
        email: `alta${String(i)}@studio.example.com`,
        password: 'Clave-larga-123',
      });
    }
    await expectTRPCError(
      h
        .caller(null, ip)
        .auth.signUp({ email: 'alta-x@studio.example.com', password: 'Clave-larga-123' }),
      'TOO_MANY_REQUESTS',
    );
  });

  it('auth.requestEmailVerification: límite por correo', async () => {
    const email = 'spam@studio.example.com';
    for (let i = 0; i < AUTH_RATE_LIMITS.verificationPerEmail.limit; i++) {
      await h.caller(null, `10.1.0.${String(i)}`).auth.requestEmailVerification({ email });
    }
    await expectTRPCError(
      h.caller(null, '10.1.0.50').auth.requestEmailVerification({ email }),
      'TOO_MANY_REQUESTS',
    );
  });
});
