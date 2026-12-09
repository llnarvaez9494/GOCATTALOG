import { createHash } from 'node:crypto';

import { schema } from '@gocattalog/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AUTH_RATE_LIMITS,
  hitRateLimit,
  pruneExpiredRateLimits,
  rateLimitKey,
  resetRateLimit,
} from './rate-limit';
import {
  createHarness,
  expectTRPCError,
  PASSWORD,
  RIVAL,
  SEED_EMAILS,
  TEST_HASH_SECRET,
  type Harness,
} from './testing/harness';

let h: Harness;
const S = TEST_HASH_SECRET;

beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h.close();
});

const advance = (ms: number) => {
  h.clock.now = new Date(h.clock.now.getTime() + ms);
};

const badLogin = (email: string, ip: string) =>
  h.caller(null, ip).auth.signIn({ email, password: 'clave-equivocada' });
const goodLogin = (email: string, ip: string) =>
  h.caller(null, ip).auth.signIn({ email, password: PASSWORD });

describe('hitRateLimit (ventana fija en Postgres)', () => {
  const rule = { name: 'test:unit', limit: 3, windowMs: 60_000 };

  it('cuenta, bloquea al pasar el límite y se reinicia con la ventana', async () => {
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await hitRateLimit(h.t.db, S, rule, 'k', h.clock.now));
    expect(results.map((r) => r.allowed)).toEqual([true, true, true, false]);
    expect(results[3]?.retryAfterSeconds).toBe(60);

    advance(60_000);
    expect((await hitRateLimit(h.t.db, S, rule, 'k', h.clock.now)).allowed).toBe(true);
  });

  it('resetRateLimit pone el contador a cero', async () => {
    const r = { name: 'test:reset', limit: 1, windowMs: 60_000 };
    await hitRateLimit(h.t.db, S, r, 'x', h.clock.now);
    expect((await hitRateLimit(h.t.db, S, r, 'x', h.clock.now)).allowed).toBe(false);
    await resetRateLimit(h.t.db, S, r, 'x');
    expect((await hitRateLimit(h.t.db, S, r, 'x', h.clock.now)).allowed).toBe(true);
  });

  it('la clave es un HMAC con secreto: ni el dato en claro ni un sha256 simple', async () => {
    await hitRateLimit(h.t.db, S, rule, 'Secreto@Example.com', h.clock.now);
    const keys = (await h.t.db.select().from(schema.authRateLimits)).map((r) => r.key);
    expect(JSON.stringify(keys)).not.toMatch(/secreto/i);

    const key = rateLimitKey(S, rule, 'secreto@example.com');
    expect(keys).toContain(key);
    const plainSha = createHash('sha256').update(`${rule.name}:secreto@example.com`).digest('hex');
    expect(key).not.toBe(plainSha);
    // Otro secreto → otra clave: sin el secreto no se puede recalcular ni revertir.
    expect(
      rateLimitKey('otro-secreto-de-al-menos-32-caracteres', rule, 'secreto@example.com'),
    ).not.toBe(key);
  });

  it('concurrente: 10 intentos simultáneos no superan el límite', async () => {
    const burst = { name: 'test:burst', limit: 5, windowMs: 60_000 };
    const all = await Promise.all(
      Array.from({ length: 10 }, () => hitRateLimit(h.t.db, S, burst, 'same', h.clock.now)),
    );
    expect(all.filter((r) => r.allowed)).toHaveLength(5);
  });

  it('pruneExpiredRateLimits borra solo ventanas vencidas', async () => {
    advance(2 * 60 * 60_000);
    await hitRateLimit(h.t.db, S, rule, 'fresh', h.clock.now);
    await pruneExpiredRateLimits(h.t.db, h.clock.now);
    const rows = await h.t.db.select().from(schema.authRateLimits);
    expect(rows.map((r) => r.key)).toEqual([rateLimitKey(S, rule, 'fresh')]);
  });
});

describe('auth.signIn sin bloqueo dirigido de cuentas', () => {
  it('5 fallos desde la IP del atacante lo bloquean a él, NO a la víctima desde su IP', async () => {
    const limit = AUTH_RATE_LIMITS.signInFailuresPerEmailIp.limit;
    for (let i = 0; i < limit; i++) {
      await expectTRPCError(badLogin(SEED_EMAILS.manufacturer, '198.18.0.1'), 'UNAUTHORIZED');
    }
    // El atacante no puede seguir probando contraseñas desde esa IP…
    await expectTRPCError(
      goodLogin(SEED_EMAILS.manufacturer, '198.18.0.1'),
      'TOO_MANY_REQUESTS',
      /RATE_LIMITED: reintenta en \d+ s/,
    );
    // …pero la víctima entra con su contraseña desde su propia IP.
    const ok = await goodLogin(SEED_EMAILS.manufacturer, '203.0.113.50');
    expect(ok.user.role).toBe('manufacturer');
  });

  it('un login exitoso reinicia el contador de fallos', async () => {
    const ip = '198.18.0.2';
    for (let i = 0; i < 4; i++) {
      await expectTRPCError(badLogin(SEED_EMAILS.dealer, ip), 'UNAUTHORIZED');
    }
    await goodLogin(SEED_EMAILS.dealer, ip);
    // Sin el reinicio, el 2º fallo de esta tanda ya sería el 6º y daría TOO_MANY_REQUESTS.
    for (let i = 0; i < AUTH_RATE_LIMITS.signInFailuresPerEmailIp.limit; i++) {
      await expectTRPCError(badLogin(SEED_EMAILS.dealer, ip), 'UNAUTHORIZED');
    }
    await expectTRPCError(badLogin(SEED_EMAILS.dealer, ip), 'TOO_MANY_REQUESTS');
  });

  it('ataque distribuido: tope alto por correo, temporal (se libera al cerrar la ventana)', async () => {
    const { limit, windowMs } = AUTH_RATE_LIMITS.signInFailuresPerEmail;
    const perIp = AUTH_RATE_LIMITS.signInFailuresPerEmailIp.limit;
    for (let i = 0; i < limit; i++) {
      const ip = `198.19.${String(Math.floor(i / perIp))}.1`;
      await expectTRPCError(badLogin(RIVAL.email, ip), 'UNAUTHORIZED');
    }
    await expectTRPCError(badLogin(RIVAL.email, '198.19.200.1'), 'TOO_MANY_REQUESTS');

    advance(windowMs);
    const ok = await goodLogin(RIVAL.email, '203.0.113.51');
    expect(ok.user.role).toBe('manufacturer');
  });

  it('límite por IP aunque cambie el correo (credential stuffing)', async () => {
    const ip = '172.16.0.1';
    for (let i = 0; i < AUTH_RATE_LIMITS.signInPerIp.limit; i++) {
      await expectTRPCError(badLogin(`u${String(i)}@x.example.com`, ip), 'UNAUTHORIZED');
    }
    await expectTRPCError(badLogin('otro@x.example.com', ip), 'TOO_MANY_REQUESTS');
  });
});

describe('rate limiting en alta y verificación', () => {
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
