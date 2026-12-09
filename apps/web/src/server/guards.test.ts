import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createHarness,
  expectTRPCError,
  RIVAL,
  SEED_EMAILS,
  SEED_IDS,
  type Harness,
} from './testing/harness';
import {
  adminProcedure,
  createCallerFactory,
  dealerProcedure,
  designerProcedure,
  manufacturerProcedure,
  protectedProcedure,
  router,
  sessionProcedure,
  tenantMemberProcedure,
} from './trpc';

/**
 * Un test por guard: router mínimo donde cada procedimiento usa UN guard y devuelve lo que
 * el guard expone en el contexto. Se prueba quién pasa y quién no, con usuarios reales del
 * seed y tokens del proveedor falso.
 */
const guardRouter = router({
  session: sessionProcedure.query(({ ctx }) => ctx.user.id),
  protected: protectedProcedure.query(({ ctx }) => ctx.user.id),
  admin: adminProcedure.query(({ ctx }) => ctx.user.role),
  manufacturer: manufacturerProcedure.query(({ ctx }) => ctx.tenantId),
  dealer: dealerProcedure.query(({ ctx }) => ctx.tenantId),
  tenantMember: tenantMemberProcedure.query(({ ctx }) => ctx.tenantId),
  designer: designerProcedure.query(({ ctx }) => ctx.designer.id),
});
const createGuardCaller = createCallerFactory(guardRouter);

let h: Harness;
const as = (email: string) =>
  createGuardCaller({ services: h.services, accessToken: h.tokenFor(email), clientIp: 'x' });
const anonymous = () =>
  createGuardCaller({ services: h.services, accessToken: null, clientIp: 'x' });

beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h.close();
});

describe('guard de autenticación (sessionProcedure)', () => {
  it('sin token → UNAUTHORIZED; token inválido → UNAUTHORIZED', async () => {
    await expectTRPCError(anonymous().session(), 'UNAUTHORIZED', 'NOT_AUTHENTICATED');
    const bogus = createGuardCaller({
      services: h.services,
      accessToken: 'tok_inventado',
      clientIp: 'x',
    });
    await expectTRPCError(bogus.session(), 'UNAUTHORIZED');
  });

  it('identidad válida sin cuenta en la plataforma → FORBIDDEN', async () => {
    h.auth.addAccount('nadie@desconocido.example.com', 'x', true);
    await expectTRPCError(
      as('nadie@desconocido.example.com').session(),
      'FORBIDDEN',
      'ACCOUNT_NOT_PROVISIONED',
    );
  });

  it('una cuenta creada por un admin se reclama con el correo verificado', async () => {
    expect(await as(SEED_EMAILS.manufacturer).session()).toBe(SEED_IDS.manufacturerUser);
  });
});

describe('guard de correo verificado (protectedProcedure)', () => {
  it('correo sin verificar: tiene sesión pero no acceso → EMAIL_NOT_VERIFIED', async () => {
    await h
      .caller(null)
      .auth.signUp({ email: 'nuevo@estudio.example.com', password: 'Clave-larga-123' });
    const caller = as('nuevo@estudio.example.com');
    await expect(caller.session()).resolves.toBeTypeOf('string');
    await expectTRPCError(caller.protected(), 'FORBIDDEN', 'EMAIL_NOT_VERIFIED');
    h.auth.verify('nuevo@estudio.example.com');
    await expect(caller.protected()).resolves.toBeTypeOf('string');
  });
});

describe('guard admin', () => {
  it('solo el admin de plataforma pasa', async () => {
    expect(await as(SEED_EMAILS.admin).admin()).toBe('admin');
    for (const email of [SEED_EMAILS.manufacturer, SEED_EMAILS.dealer, SEED_EMAILS.designer]) {
      await expectTRPCError(as(email).admin(), 'FORBIDDEN', 'ROLE_NOT_ALLOWED');
    }
  });
});

describe('guard manufacturer', () => {
  it('pasa solo un fabricante y su tenant sale de la base, no del input', async () => {
    expect(await as(SEED_EMAILS.manufacturer).manufacturer()).toBe(SEED_IDS.manufacturer);
    expect(await as(RIVAL.email).manufacturer()).toBe(RIVAL.tenantId);
    for (const email of [SEED_EMAILS.admin, SEED_EMAILS.dealer, SEED_EMAILS.designer]) {
      await expectTRPCError(as(email).manufacturer(), 'FORBIDDEN');
    }
  });
});

describe('guard dealer', () => {
  it('pasa solo un dealer, con su propio tenant', async () => {
    expect(await as(SEED_EMAILS.dealer).dealer()).toBe(SEED_IDS.dealer);
    for (const email of [SEED_EMAILS.admin, SEED_EMAILS.manufacturer, SEED_EMAILS.designer]) {
      await expectTRPCError(as(email).dealer(), 'FORBIDDEN');
    }
  });
});

describe('guard tenantMember (manufacturer o dealer)', () => {
  it('cada miembro recibe SU tenant; admin y designer no pasan', async () => {
    expect(await as(SEED_EMAILS.manufacturer).tenantMember()).toBe(SEED_IDS.manufacturer);
    expect(await as(SEED_EMAILS.dealer).tenantMember()).toBe(SEED_IDS.dealer);
    await expectTRPCError(as(SEED_EMAILS.admin).tenantMember(), 'FORBIDDEN');
    await expectTRPCError(as(SEED_EMAILS.designer).tenantMember(), 'FORBIDDEN');
  });
});

describe('guard designer', () => {
  it('pasa solo un diseñador y expone su propio perfil', async () => {
    expect(await as(SEED_EMAILS.designer).designer()).toBe(SEED_IDS.designer);
    for (const email of [SEED_EMAILS.admin, SEED_EMAILS.manufacturer, SEED_EMAILS.dealer]) {
      await expectTRPCError(as(email).designer(), 'FORBIDDEN');
    }
  });
});
