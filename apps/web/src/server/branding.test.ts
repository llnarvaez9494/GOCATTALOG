import { eq, schema } from '@gocattalog/db';
import { TenantThemeProvider } from '@gocattalog/ui';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createHarness, expectTRPCError, SEED_IDS, type Harness } from './testing/harness';

let h: Harness;
const TENANT = SEED_IDS.manufacturer;

beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h.close();
});

/** Lo que vería el navegador: el HTML del provider con el branding que entrega la API. */
async function renderedTheme(): Promise<string> {
  const { branding } = await h.caller().tenant.branding({ tenantId: TENANT });
  return renderToStaticMarkup(
    createElement(TenantThemeProvider, {
      branding,
      applyToDocument: false,
      children: createElement('span'),
    }),
  );
}

describe('branding por tenant de punta a punta (base → API → tema)', () => {
  it('es público y devuelve solo nombre + branding validado', async () => {
    const res = await h.caller().tenant.branding({ tenantId: TENANT });
    expect(Object.keys(res).sort()).toEqual(['branding', 'name', 'tenantId']);
    expect(res.branding.primaryColor).toBeTruthy();
  });

  it('cambiar branding_json en la base cambia colores y logo de la interfaz, sin tocar código', async () => {
    const before = await renderedTheme();
    expect(before).not.toContain('rgb(150 20 60)');

    await h.t.db
      .update(schema.tenants)
      .set({
        brandingJson: {
          primaryColor: 'rgb(150 20 60)',
          accentColor: 'oklch(0.7 0.15 80)',
          fontFamily: 'Inter, sans-serif',
          logoUrl: 'https://cdn.example.com/tenant/logo.svg',
        },
      })
      .where(eq(schema.tenants.id, TENANT));

    const after = await renderedTheme();
    expect(after).toContain('--color-primary:rgb(150 20 60)');
    expect(after).toContain('--color-accent:oklch(0.7 0.15 80)');
    expect(after).toContain('--font-family:Inter, sans-serif');
    expect(after).toContain('--logo-url:url(&quot;https://cdn.example.com/tenant/logo.svg&quot;)');
  });

  it('un branding_json malicioso no llega al CSS', async () => {
    await h.t.db
      .update(schema.tenants)
      .set({
        brandingJson: { primaryColor: 'red;}</style><script>', logoUrl: 'javascript:alert(1)' },
      })
      .where(eq(schema.tenants.id, TENANT));
    const res = await h.caller().tenant.branding({ tenantId: TENANT });
    expect(res.branding).toEqual({});
    expect(await renderedTheme()).not.toMatch(/script|javascript/);
  });

  it('tenant inexistente → NOT_FOUND', async () => {
    await expectTRPCError(
      h.caller().tenant.branding({ tenantId: '00000000-0000-4000-8000-000000000000' }),
      'NOT_FOUND',
    );
  });
});
