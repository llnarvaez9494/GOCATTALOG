import { randomUUID } from 'node:crypto';

import { eq, schema } from '@gocattalog/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createHarness,
  expectTRPCError,
  RIVAL,
  SEED_EMAILS,
  SEED_IDS,
  type Harness,
} from './testing/harness';

let h: Harness;
const as = (email: string) => h.caller(h.tokenFor(email));
const PRODUCT = SEED_IDS.product(1); // Aria Task Chair, tenant del fabricante del seed

beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h.close();
});

describe('aislamiento entre tenants', () => {
  it('el fabricante ve el precio exacto de SU producto', async () => {
    const res = await as(SEED_EMAILS.manufacturer).catalog.productPrice({ productId: PRODUCT });
    expect(res).toMatchObject({ visibility: 'exact', basePrice: '685.00', currency: 'USD' });
  });

  it('un fabricante NO puede leer datos de otro tenant (NOT_FOUND, sin revelar existencia)', async () => {
    await expectTRPCError(
      as(RIVAL.email).catalog.productPrice({ productId: PRODUCT }),
      'NOT_FOUND',
    );
  });

  it('un dealer tampoco puede leer productos de un tenant ajeno', async () => {
    await expectTRPCError(
      as(SEED_EMAILS.dealer).catalog.productPrice({ productId: PRODUCT }),
      'NOT_FOUND',
    );
  });

  it('un fabricante no puede aprobar vínculos de otro tenant', async () => {
    const [designerUser] = await h.t.db
      .insert(schema.users)
      .values({
        role: 'designer',
        email: 'ext@estudio-x.example.com',
        emailDomain: 'estudio-x.example.com',
      })
      .returning();
    const [designer] = await h.t.db
      .insert(schema.designers)
      .values({ userId: designerUser?.id ?? '' })
      .returning();
    const [link] = await h.t.db
      .insert(schema.designerLinks)
      .values({ designerId: designer?.id ?? '', tenantId: SEED_IDS.manufacturer })
      .returning();
    const linkId = link?.id ?? '';

    await expectTRPCError(as(RIVAL.email).designerLinks.approve({ linkId }), 'NOT_FOUND');
    await expectTRPCError(as(SEED_EMAILS.dealer).designerLinks.approve({ linkId }), 'NOT_FOUND');
    await expectTRPCError(as(SEED_EMAILS.designer).designerLinks.approve({ linkId }), 'FORBIDDEN');
    const still = await h.t.db.query.designerLinks.findFirst({
      where: eq(schema.designerLinks.id, linkId),
    });
    expect(still?.status).toBe('pending');

    // El dueño del tenant sí puede.
    await expect(as(SEED_EMAILS.manufacturer).designerLinks.approve({ linkId })).resolves.toEqual({
      id: linkId,
      status: 'approved',
    });
  });

  it('el admin de plataforma accede a cualquier tenant', async () => {
    const res = await as(SEED_EMAILS.admin).catalog.productPrice({ productId: PRODUCT });
    expect(res.visibility).toBe('exact');
  });

  it('un producto con soft delete no se expone a nadie', async () => {
    const id = randomUUID();
    await h.t.db.insert(schema.products).values({
      id,
      tenantId: SEED_IDS.manufacturer,
      sku: 'DEL-1',
      name: 'Borrado',
      officeCategory: 'storage',
      basePrice: '10.00',
      deletedAt: new Date(),
    });
    await expectTRPCError(
      as(SEED_EMAILS.manufacturer).catalog.productPrice({ productId: id }),
      'NOT_FOUND',
    );
  });
});

describe('precio trade para diseñadores', () => {
  const setLink = (status: 'approved' | 'pending' | 'revoked' | 'rejected') =>
    h.t.db
      .update(schema.designerLinks)
      .set({ status })
      .where(eq(schema.designerLinks.id, SEED_IDS.designerLink));

  it('con vínculo APROBADO ve el precio exacto', async () => {
    await setLink('approved');
    const res = await as(SEED_EMAILS.designer).catalog.productPrice({ productId: PRODUCT });
    expect(res).toMatchObject({ visibility: 'exact', basePrice: '685.00' });
  });

  it.each(['pending', 'revoked', 'rejected'] as const)(
    'con vínculo %s NO ve el precio exacto',
    async (status) => {
      await setLink(status);
      const res = await as(SEED_EMAILS.designer).catalog.productPrice({ productId: PRODUCT });
      expect(res).toEqual({
        productId: PRODUCT,
        sku: 'NB-TS-100',
        name: 'Aria Task Chair',
        visibility: 'hidden',
      });
      expect(res).not.toHaveProperty('basePrice');
    },
  );

  it('sin vínculo alguno NO ve el precio exacto', async () => {
    await setLink('approved');
    await h
      .caller(null)
      .auth.signUp({ email: 'solo@freelance.example.com', password: 'Clave-larga-123' });
    h.auth.verify('solo@freelance.example.com');
    const res = await as('solo@freelance.example.com').catalog.productPrice({ productId: PRODUCT });
    expect(res.visibility).toBe('hidden');
    expect(res).not.toHaveProperty('basePrice');
  });

  it('un diseñador suspendido pierde el acceso aunque el vínculo siga aprobado', async () => {
    await setLink('approved');
    await h.t.db
      .update(schema.designers)
      .set({ status: 'suspended' })
      .where(eq(schema.designers.id, SEED_IDS.designer));
    const res = await as(SEED_EMAILS.designer).catalog.productPrice({ productId: PRODUCT });
    expect(res.visibility).toBe('hidden');
    await h.t.db
      .update(schema.designers)
      .set({ status: 'verified' })
      .where(eq(schema.designers.id, SEED_IDS.designer));
  });
});
