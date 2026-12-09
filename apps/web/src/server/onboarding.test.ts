import { eq, schema } from '@gocattalog/db';
import type { SaveStepInput } from '@gocattalog/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ONBOARDING_ERRORS } from './routers/onboarding';
import {
  createHarness,
  expectTRPCError,
  PASSWORD,
  RIVAL,
  SEED_EMAILS,
  SEED_IDS,
  type Harness,
} from './testing/harness';

/** Fabricante recién creado por un admin: sin onboarding. */
const NEW = {
  tenantId: '0a000000-0000-4000-8000-0000000000e1',
  userId: '0b000000-0000-4000-8000-0000000000e1',
  email: 'owner@fresh-maker.example.com',
};

const STEPS = {
  identity: {
    step: 1,
    advance: true,
    data: {
      logoUrl: 'https://cdn.fresh-maker.example.com/logo.png',
      primaryColor: '#0f766e',
      secondaryColor: '#f1f5f9',
      accentColor: '#f59e0b',
      fontFamily: 'Georgia, "Times New Roman", serif',
    },
  },
  contact: {
    step: 2,
    advance: true,
    data: {
      tradeName: 'Fresh Maker',
      legalName: 'Fresh Maker Furniture Inc.',
      quoteEmail: 'quotes@fresh-maker.example.com',
      phone: '+1 555 201 3344',
      website: 'https://fresh-maker.example.com',
    },
  },
  locale: { step: 3, advance: true, data: { locale: 'fr' } },
  categories: { step: 4, advance: true, data: { categories: ['task_seating', 'lounge'] } },
  pricing: { step: 5, advance: true, data: { enterpriseThreshold: 25, currency: 'CAD' } },
} as const satisfies Record<string, SaveStepInput>;

let h: Harness;

/** Inicia sesión como lo haría el navegador (auth.signIn) y devuelve un cliente con ese token. */
async function login(email = NEW.email) {
  const { session } = await h.caller(null).auth.signIn({ email, password: PASSWORD });
  return { token: session.accessToken, api: h.caller(session.accessToken) };
}

beforeAll(async () => {
  h = await createHarness();
  await h.t.db
    .insert(schema.tenants)
    .values({ id: NEW.tenantId, name: 'Fresh Maker (alta)', contactEmail: NEW.email });
  await h.t.db.insert(schema.users).values({
    id: NEW.userId,
    tenantId: NEW.tenantId,
    role: 'manufacturer',
    email: NEW.email,
    emailDomain: 'fresh-maker.example.com',
  });
  h.auth.addAccount(NEW.email, PASSWORD, true);
});
afterAll(async () => {
  await h.close();
});

describe('guardado parcial del onboarding', () => {
  it('un fabricante nuevo empieza en el paso 1 y auth.me lo marca como pendiente', async () => {
    const { api } = await login();
    const state = await api.onboarding.state();
    expect(state).toMatchObject({ step: 1, resumeAt: 1, completedAt: null });
    expect(state.identity.saved).toBe(false);
    expect(state.availableCategories.map((c) => c.code)).toContain('task_seating');
    const me = await api.auth.me();
    expect(me.tenant?.onboarding).toEqual({ step: 1, completed: false });
  });

  it('sale en el paso 2, cierra sesión y al volver retoma en el paso 2 con lo guardado', async () => {
    const first = await login();
    expect(await first.api.onboarding.saveStep(STEPS.identity)).toEqual({
      step: 2,
      completed: false,
    });
    // En el paso 2 pulsa "Guardar y salir": guarda sin avanzar…
    expect(await first.api.onboarding.saveStep({ ...STEPS.contact, advance: false })).toEqual({
      step: 2,
      completed: false,
    });
    // …y cierra sesión: el token ya no sirve.
    await first.api.auth.logout();
    await expectTRPCError(first.api.onboarding.state(), 'UNAUTHORIZED');

    // Vuelve otro día con una sesión nueva.
    const again = await login();
    const state = await again.api.onboarding.state();
    expect(state.resumeAt).toBe(2);
    expect(state.identity).toMatchObject({ ...STEPS.identity.data, saved: true });
    expect(state.contact).toEqual(STEPS.contact.data);
    expect((await again.api.auth.me()).tenant?.onboarding).toEqual({ step: 2, completed: false });
  });

  it('el branding guardado es el que sirve tenant.branding (TenantThemeProvider)', async () => {
    const branding = await h.caller(null).tenant.branding({ tenantId: NEW.tenantId });
    expect(branding).toEqual({
      tenantId: NEW.tenantId,
      name: 'Fresh Maker',
      branding: STEPS.identity.data,
    });
  });

  it('no se puede saltar a un paso al que no se llegó', async () => {
    const { api } = await login();
    await expectTRPCError(
      api.onboarding.saveStep(STEPS.pricing),
      'BAD_REQUEST',
      ONBOARDING_ERRORS.STEP_NOT_REACHED,
    );
    await expectTRPCError(api.onboarding.complete({ skip: true }), 'BAD_REQUEST');
  });

  it('el servidor valida con el mismo esquema Zod que el formulario', async () => {
    const { api } = await login();
    await expectTRPCError(
      api.onboarding.saveStep({
        step: 2,
        advance: true,
        data: { ...STEPS.contact.data, quoteEmail: 'no-es-un-correo' },
      }),
      'BAD_REQUEST',
    );
    await expectTRPCError(
      api.onboarding.saveStep({
        step: 1,
        advance: true,
        data: { ...STEPS.identity.data, primaryColor: 'red;}body{display:none' },
      }),
      'BAD_REQUEST',
    );
  });

  it('pasos 2–5 guardan contacto, idioma, categorías y precios', async () => {
    const { api } = await login();
    await api.onboarding.saveStep(STEPS.contact);
    await api.onboarding.saveStep(STEPS.locale);
    await expectTRPCError(
      api.onboarding.saveStep({ step: 4, advance: true, data: { categories: ['spaceship'] } }),
      'BAD_REQUEST',
      ONBOARDING_ERRORS.UNKNOWN_CATEGORY,
    );
    await api.onboarding.saveStep(STEPS.categories);
    // Cambiar de opinión reemplaza la selección (no la acumula).
    await api.onboarding.saveStep({
      ...STEPS.categories,
      data: { categories: ['lounge', 'storage'] },
    });
    expect(await api.onboarding.saveStep(STEPS.pricing)).toEqual({ step: 6, completed: false });

    const [tenant] = await h.t.db
      .select()
      .from(schema.tenants)
      .where(eq(schema.tenants.id, NEW.tenantId));
    expect(tenant).toMatchObject({
      name: 'Fresh Maker',
      legalName: 'Fresh Maker Furniture Inc.',
      quoteEmail: 'quotes@fresh-maker.example.com',
      phone: '+1 555 201 3344',
      website: 'https://fresh-maker.example.com',
      localeDefault: 'fr',
      enterpriseThreshold: 25,
      currency: 'CAD',
      onboardingStep: 6,
      onboardingCompletedAt: null,
    });
    const categories = await h.t.ex.query<{ category_code: string }>(
      `SELECT category_code FROM tenant_categories WHERE tenant_id = $1 ORDER BY category_code`,
      [NEW.tenantId],
    );
    expect(categories.map((c) => c.category_code)).toEqual(['lounge', 'storage']);
    // Lo que verá el diseñador en los filtros del Finder.
    const finder = await h.caller(null).tenant.categories({ tenantId: NEW.tenantId });
    expect(finder.map((c) => c.code)).toEqual(['storage', 'lounge']);
  });

  it('volver a un paso anterior y guardarlo no hace perder el avance', async () => {
    const { api } = await login();
    expect(await api.onboarding.saveStep(STEPS.locale)).toEqual({ step: 6, completed: false });
  });
});

describe('"necesito ayuda"', () => {
  it('crea una solicitud de asistencia en audit_log con el paso', async () => {
    const { api } = await login();
    await api.onboarding.requestHelp({ step: 4, message: '¿Qué categoría uso para pods?' });
    const rows = await h.t.ex.query<{
      action: string;
      actor_id: string;
      tenant_id: string;
      metadata_json: Record<string, unknown>;
    }>(
      `SELECT action, actor_id, tenant_id, metadata_json FROM audit_log
        WHERE action = 'onboarding.help_requested'`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actor_id: NEW.userId,
      tenant_id: NEW.tenantId,
      metadata_json: { step: 4, stepKey: 'categories', message: '¿Qué categoría uso para pods?' },
    });
  });

  it('tiene rate limit (5 por hora por usuario)', async () => {
    const { api } = await login();
    for (let i = 0; i < 4; i++) await api.onboarding.requestHelp({ step: 1 });
    await expectTRPCError(api.onboarding.requestHelp({ step: 1 }), 'TOO_MANY_REQUESTS');
  });
});

describe('fin del onboarding', () => {
  it('el primer producto debe usar una categoría elegida', async () => {
    const { api } = await login();
    await expectTRPCError(
      api.onboarding.complete({
        skip: false,
        product: { sku: 'FM-1', name: 'Desk', officeCategory: 'workstation', basePrice: 900 },
      }),
      'BAD_REQUEST',
      ONBOARDING_ERRORS.CATEGORY_NOT_SELECTED,
    );
  });

  it('termina con el primer producto: catálogo listo, suscripción en none', async () => {
    const { api } = await login();
    const result = await api.onboarding.complete({
      skip: false,
      product: {
        sku: 'FM-LNG-1',
        name: 'Harbor Lounge Chair',
        officeCategory: 'lounge',
        basePrice: 1250.5,
      },
    });
    expect(result.productId).toEqual(expect.any(String));
    const [product] = await h.t.db
      .select()
      .from(schema.products)
      .where(eq(schema.products.sku, 'FM-LNG-1'));
    expect(product).toMatchObject({
      tenantId: NEW.tenantId,
      officeCategory: 'lounge',
      basePrice: '1250.50',
      currency: 'CAD',
      enterpriseThreshold: 25,
      status: 'draft',
    });
    const state = await api.onboarding.state();
    expect(state).toMatchObject({ resumeAt: null, subscriptionStatus: 'none' });
    expect(state.completedAt).toBe(h.clock.now.toISOString());
    expect((await api.auth.me()).tenant?.onboarding).toEqual({ step: 6, completed: true });
    // Repetir es inocuo (no crea otro producto).
    expect((await api.onboarding.complete({ skip: true })).productId).toBeNull();
  });
});

describe('aislamiento y roles', () => {
  it('cada fabricante solo ve y edita SU onboarding', async () => {
    const rival = h.caller(h.tokenFor(RIVAL.email));
    const state = await rival.onboarding.state();
    expect(state.contact.tradeName).toBe('Rival Manufacturing (test)');
    await rival.onboarding.saveStep(STEPS.identity);
    const fresh = await h.caller(null).tenant.branding({ tenantId: NEW.tenantId });
    expect(fresh.branding.primaryColor).toBe('#0f766e');
  });

  it('dealer, diseñador y admin no usan el wizard de fabricante', async () => {
    for (const email of [SEED_EMAILS.dealer, SEED_EMAILS.designer, SEED_EMAILS.admin]) {
      await expectTRPCError(h.caller(h.tokenFor(email)).onboarding.state(), 'FORBIDDEN');
    }
  });

  it('el fabricante demo del seed ya terminó su onboarding', async () => {
    const api = h.caller(h.tokenFor(SEED_EMAILS.manufacturer));
    expect((await api.auth.me()).tenant?.onboarding).toEqual({ step: 6, completed: true });
    const finder = await h.caller(null).tenant.categories({ tenantId: SEED_IDS.manufacturer });
    expect(finder.length).toBeGreaterThan(0);
  });
});
