import { createHash } from 'node:crypto';

import { and, eq, schema } from '@gocattalog/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { pseudonymize } from './pseudonym';
import {
  createHarness,
  expectTRPCError,
  PASSWORD,
  SEED_EMAILS,
  SEED_IDS,
  TEST_HASH_SECRET,
  type Harness,
} from './testing/harness';

let h: Harness;
const findUser = (email: string) =>
  h.t.db.query.users.findFirst({ where: eq(schema.users.email, email) });

beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h.close();
});

describe('auth.signUp', () => {
  it('extrae el dominio corporativo del correo y lo guarda en users.email_domain', async () => {
    const res = await h.caller(null).auth.signUp({
      email: '  Ana.Ruiz@Studio-Norte.COM ',
      password: 'Clave-larga-123',
    });
    expect(res.ok).toBe(true);
    const user = await findUser('ana.ruiz@studio-norte.com');
    expect(user).toMatchObject({
      emailDomain: 'studio-norte.com',
      role: 'designer',
      tenantId: null,
      verifiedAt: null,
    });
    const designer = await h.t.db.query.designers.findFirst({
      where: eq(schema.designers.userId, user?.id ?? ''),
    });
    expect(designer?.status).toBe('pending');
    expect(h.auth.verificationEmails).toContain('ana.ruiz@studio-norte.com');
  });

  it('registrarse dos veces da la MISMA respuesta y no duplica (anti-enumeración)', async () => {
    const input = { email: 'dup@studio-norte.com', password: 'Clave-larga-123' };
    const first = await h.caller(null, '198.51.100.1').auth.signUp(input);
    const second = await h.caller(null, '198.51.100.1').auth.signUp(input);
    expect(second).toEqual(first);
    const rows = await h.t.db
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, 'dup@studio-norte.com'));
    expect(rows).toHaveLength(1);
  });

  it('valida el correo y la contraseña en el servidor', async () => {
    await expectTRPCError(
      h.caller(null).auth.signUp({ email: 'no-es-correo', password: 'Clave-larga-123' }),
      'BAD_REQUEST',
    );
    await expectTRPCError(
      h.caller(null).auth.signUp({ email: 'x@y.example.com', password: 'corta' }),
      'BAD_REQUEST',
    );
  });
});

describe('auth.signIn no aplica la política de contraseñas del alta', () => {
  const email = 'corto@northbeam.example.com';

  beforeAll(async () => {
    // Cuenta creada por un admin con una contraseña de 6 caracteres (Supabase acepta ≥ 6;
    // nuestra política de alta exige 10).
    await h.t.db.insert(schema.users).values({
      tenantId: SEED_IDS.manufacturer,
      role: 'manufacturer',
      email,
      emailDomain: 'northbeam.example.com',
    });
    h.auth.addAccount(email, 'abc123', true);
  });

  it('login con contraseña CORTA que es la correcta → funciona', async () => {
    const res = await h.caller(null, '192.0.2.40').auth.signIn({ email, password: 'abc123' });
    expect(res.user).toMatchObject({ role: 'manufacturer', tenantId: SEED_IDS.manufacturer });
  });

  it('contraseña corta incorrecta → UNAUTHORIZED (no BAD_REQUEST por la política)', async () => {
    await expectTRPCError(
      h.caller(null, '192.0.2.41').auth.signIn({ email, password: 'xyz' }),
      'UNAUTHORIZED',
    );
  });

  it('solo se rechaza una contraseña vacía (o un payload gigante)', async () => {
    await expectTRPCError(h.caller(null).auth.signIn({ email, password: '' }), 'BAD_REQUEST');
    await expectTRPCError(
      h.caller(null).auth.signIn({ email, password: 'x'.repeat(1025) }),
      'BAD_REQUEST',
    );
  });

  it('el alta SÍ sigue exigiendo la política (mínimo 10)', async () => {
    await expectTRPCError(
      h.caller(null).auth.signUp({ email: 'nuevo-corto@x.example.com', password: 'abc123' }),
      'BAD_REQUEST',
    );
  });
});

describe('auth.signIn', () => {
  it('correo sin verificar → FORBIDDEN EMAIL_NOT_VERIFIED', async () => {
    await h
      .caller(null, '198.51.100.2')
      .auth.signUp({ email: 'pend@x.example.com', password: PASSWORD });
    await expectTRPCError(
      h
        .caller(null, '198.51.100.2')
        .auth.signIn({ email: 'pend@x.example.com', password: PASSWORD }),
      'FORBIDDEN',
      'EMAIL_NOT_VERIFIED',
    );
  });

  it('credenciales malas → UNAUTHORIZED sin decir cuál falló', async () => {
    await expectTRPCError(
      h.caller(null).auth.signIn({ email: SEED_EMAILS.manufacturer, password: 'otra-clave-123' }),
      'UNAUTHORIZED',
      'Credenciales inválidas',
    );
  });

  it('login exitoso: devuelve sesión + rol/tenant y queda en audit_log', async () => {
    const res = await h.caller(null, '192.0.2.7').auth.signIn({
      email: SEED_EMAILS.manufacturer,
      password: PASSWORD,
    });
    expect(res.user).toMatchObject({ role: 'manufacturer', tenantId: SEED_IDS.manufacturer });
    expect(res.session.accessToken).toMatch(/^tok_/);

    const audit = await h.t.db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.action, 'auth.login'),
          eq(schema.auditLog.actorId, SEED_IDS.manufacturerUser),
        ),
      );
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      actorId: SEED_IDS.manufacturerUser,
      tenantId: SEED_IDS.manufacturer,
      targetType: 'user',
      targetId: SEED_IDS.manufacturerUser,
    });
    const meta = audit[0]?.metadataJson as Record<string, unknown>;
    // La IP no se guarda en claro ni como sha256 simple (reversible): es un HMAC con secreto.
    expect(meta.ipHash).toBe(pseudonymize(TEST_HASH_SECRET, 'audit:ip', '192.0.2.7'));
    expect(meta.ipHash).not.toBe(createHash('sha256').update('192.0.2.7').digest('hex'));
    expect(JSON.stringify(meta)).not.toContain('192.0.2.7');
    expect(JSON.stringify(audit)).not.toContain(PASSWORD);
  });

  it('el primer login verificado sincroniza users.verified_at', async () => {
    const before = await findUser(SEED_EMAILS.dealer);
    expect(before?.verifiedAt).toBeNull();
    await h.caller(null).auth.signIn({ email: SEED_EMAILS.dealer, password: PASSWORD });
    const after = await findUser(SEED_EMAILS.dealer);
    expect(after?.verifiedAt).toEqual(h.clock.now);
  });
});

describe('auth.me y auth.logout', () => {
  it('auth.me devuelve usuario, rol y tenant', async () => {
    const me = await h.caller(h.tokenFor(SEED_EMAILS.dealer)).auth.me();
    expect(me).toEqual({
      user: {
        id: SEED_IDS.dealerUser,
        email: SEED_EMAILS.dealer,
        emailDomain: 'atlasdealers.example.com',
        role: 'dealer',
        emailVerified: true,
      },
      // onboarding: solo los fabricantes pasan por el wizard.
      tenant: { id: SEED_IDS.dealer, name: 'Atlas Office Dealers (demo)', onboarding: null },
    });
    const admin = await h.caller(h.tokenFor(SEED_EMAILS.admin)).auth.me();
    expect(admin.user.role).toBe('admin');
    expect(admin.tenant).toBeNull(); // admin de plataforma: sin tenant
  });

  it('auth.me sin sesión → UNAUTHORIZED', async () => {
    await expectTRPCError(h.caller(null).auth.me(), 'UNAUTHORIZED');
  });

  it('auth.logout revoca el token: el siguiente request ya no pasa', async () => {
    const token = h.tokenFor(SEED_EMAILS.designer);
    await expect(h.caller(token).auth.logout()).resolves.toEqual({ ok: true });
    await expectTRPCError(h.caller(token).auth.me(), 'UNAUTHORIZED');
  });
});

describe('auth.requestEmailVerification', () => {
  it('responde igual exista o no la cuenta, y reenvía el correo', async () => {
    const a = await h.caller(null, '198.51.100.9').auth.requestEmailVerification({
      email: 'pend@x.example.com',
    });
    const b = await h.caller(null, '198.51.100.9').auth.requestEmailVerification({
      email: 'no-existe@x.example.com',
    });
    expect(a).toEqual(b);
    expect(
      h.auth.verificationEmails.filter((e) => e === 'pend@x.example.com').length,
    ).toBeGreaterThan(1);
  });
});
