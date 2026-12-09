import { eq, schema } from '@gocattalog/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AUDIT_ACTIONS, auditImpersonationStart } from './audit';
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
const auditRows = (action: string) =>
  h.t.db.select().from(schema.auditLog).where(eq(schema.auditLog.action, action));

beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h.close();
});

async function pendingLink(
  tenantId: string,
  email: string,
  designerStatus: 'pending' | 'verified' | 'suspended' | 'rejected' = 'pending',
): Promise<string> {
  const [user] = await h.t.db
    .insert(schema.users)
    .values({ role: 'designer', email, emailDomain: email.split('@')[1] ?? '' })
    .returning();
  const [designer] = await h.t.db
    .insert(schema.designers)
    .values({ userId: user?.id ?? '', status: designerStatus })
    .returning();
  const [link] = await h.t.db
    .insert(schema.designerLinks)
    .values({ designerId: designer?.id ?? '', tenantId })
    .returning();
  return link?.id ?? '';
}

describe('audit_log: aprobación de vínculo', () => {
  it('registra quién aprobó, en qué tenant y a qué diseñador', async () => {
    const linkId = await pendingLink(SEED_IDS.manufacturer, 'a1@estudio.example.com');
    await as(SEED_EMAILS.manufacturer).designerLinks.approve({ linkId });

    const rows = await auditRows(AUDIT_ACTIONS.DESIGNER_LINK_APPROVE);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorId: SEED_IDS.manufacturerUser,
      tenantId: SEED_IDS.manufacturer,
      targetType: 'designer_link',
      targetId: linkId,
    });
    const link = await h.t.db.query.designerLinks.findFirst({
      where: eq(schema.designerLinks.id, linkId),
    });
    expect(link).toMatchObject({ status: 'approved', approvedBy: SEED_IDS.manufacturerUser });
  });

  it('un intento rechazado no deja registro (misma transacción)', async () => {
    const linkId = await pendingLink(SEED_IDS.manufacturer, 'a2@estudio.example.com');
    const before = (await auditRows(AUDIT_ACTIONS.DESIGNER_LINK_APPROVE)).length;
    await expectTRPCError(as(RIVAL.email).designerLinks.approve({ linkId }), 'NOT_FOUND');
    expect(await auditRows(AUDIT_ACTIONS.DESIGNER_LINK_APPROVE)).toHaveLength(before);
  });

  it.each(['suspended', 'rejected'] as const)(
    'no se puede aprobar el vínculo de un diseñador %s (y no queda auditoría)',
    async (status) => {
      const linkId = await pendingLink(
        SEED_IDS.manufacturer,
        `${status}@estudio.example.com`,
        status,
      );
      const before = (await auditRows(AUDIT_ACTIONS.DESIGNER_LINK_APPROVE)).length;
      for (const email of [SEED_EMAILS.manufacturer, SEED_EMAILS.admin]) {
        await expectTRPCError(
          as(email).designerLinks.approve({ linkId }),
          'BAD_REQUEST',
          'DESIGNER_NOT_ACTIVE',
        );
      }
      const link = await h.t.db.query.designerLinks.findFirst({
        where: eq(schema.designerLinks.id, linkId),
      });
      expect(link?.status).toBe('pending');
      expect(await auditRows(AUDIT_ACTIONS.DESIGNER_LINK_APPROVE)).toHaveLength(before);
    },
  );
});

describe('audit_log: cambio de rol', () => {
  it('admin cambia un diseñador a fabricante de un tenant: queda el antes y el después', async () => {
    const [user] = await h.t.db
      .insert(schema.users)
      .values({
        role: 'designer',
        email: 'promo@rival-mfg.example.com',
        emailDomain: 'rival-mfg.example.com',
      })
      .returning();
    const userId = user?.id ?? '';

    await as(SEED_EMAILS.admin).admin.setUserRole({
      userId,
      role: 'manufacturer',
      tenantId: RIVAL.tenantId,
    });

    const rows = await auditRows(AUDIT_ACTIONS.USER_ROLE_CHANGE);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorId: SEED_IDS.adminUser,
      tenantId: RIVAL.tenantId,
      targetType: 'user',
      targetId: userId,
      metadataJson: {
        from: 'designer',
        to: 'manufacturer',
        fromTenant: null,
        toTenant: RIVAL.tenantId,
      },
    });
  });

  it('solo el admin puede cambiar roles, y nunca el suyo propio', async () => {
    const input = { userId: SEED_IDS.dealerUser, role: 'designer' as const };
    for (const email of [SEED_EMAILS.manufacturer, SEED_EMAILS.dealer, SEED_EMAILS.designer]) {
      await expectTRPCError(as(email).admin.setUserRole(input), 'FORBIDDEN');
    }
    await expectTRPCError(
      as(SEED_EMAILS.admin).admin.setUserRole({ userId: SEED_IDS.adminUser, role: 'designer' }),
      'BAD_REQUEST',
    );
  });

  it('valida la regla de tenant y no deja auditoría si falla', async () => {
    const before = (await auditRows(AUDIT_ACTIONS.USER_ROLE_CHANGE)).length;
    await expectTRPCError(
      as(SEED_EMAILS.admin).admin.setUserRole({
        userId: SEED_IDS.dealerUser,
        role: 'manufacturer',
      }),
      'BAD_REQUEST',
    );
    await expectTRPCError(
      as(SEED_EMAILS.admin).admin.setUserRole({
        userId: SEED_IDS.dealerUser,
        role: 'manufacturer',
        tenantId: '0f000000-0000-4000-8000-0000000000ff',
      }),
      'BAD_REQUEST',
      'El tenant no existe',
    );
    expect(await auditRows(AUDIT_ACTIONS.USER_ROLE_CHANGE)).toHaveLength(before);
  });
});

describe('audit_log: "entrar como" (preparado para el Prompt 25)', () => {
  it('el helper registra la impersonación con el motivo', async () => {
    await auditImpersonationStart(h.t.db, {
      adminId: SEED_IDS.adminUser,
      targetUserId: SEED_IDS.manufacturerUser,
      targetTenantId: SEED_IDS.manufacturer,
      reason: 'Soporte: ticket #123',
    });
    const rows = await auditRows(AUDIT_ACTIONS.ADMIN_IMPERSONATE_START);
    expect(rows[0]).toMatchObject({
      actorId: SEED_IDS.adminUser,
      tenantId: SEED_IDS.manufacturer,
      targetId: SEED_IDS.manufacturerUser,
      metadataJson: { reason: 'Soporte: ticket #123' },
    });
  });
});
