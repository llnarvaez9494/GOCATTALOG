import { eq, schema } from '@gocattalog/db';
import { SEED_IDS } from '@gocattalog/db/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createHarness, expectTRPCError, SEED_EMAILS, type Harness } from './testing/harness';

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(async () => {
  await h.close();
});

const maria = () => h.caller(h.tokenFor(SEED_EMAILS.designer));
const ops = () => h.caller(h.tokenFor(SEED_EMAILS.manufacturer));
const dealer = () => h.caller(h.tokenFor(SEED_EMAILS.dealer));
const ARIA = SEED_IDS.product(1);
const message = '¿Tienen quickship para 40 unidades de Aria en negro?';

describe('"Hablar con un especialista" (Prompt 22)', () => {
  it('desde la ficha: crea la consulta, avisa al fabricante (panel + correo) y deja audit', async () => {
    const res = await maria().specialist.create({
      context: { kind: 'product', productId: ARIA },
      message: `  ${message}  `,
    });
    expect(res).toMatchObject({ status: 'open', routedToDealer: false, emailsQueued: 1 });
    const [row] = await h.services.db
      .select()
      .from(schema.specialistInquiries)
      .where(eq(schema.specialistInquiries.id, res.id));
    expect(row).toMatchObject({
      tenantId: SEED_IDS.manufacturer,
      dealerId: null,
      productId: ARIA,
      quoteId: null,
      status: 'open',
      message,
    });
    await vi.waitFor(() => {
      expect(h.sentEmails.find((e) => e.to === 'quotes@northbeam.example.com')).toBeDefined();
    });
    const email = h.sentEmails.find((e) => e.to === 'quotes@northbeam.example.com');
    expect(email?.subject).toContain('Specialist inquiry from');
    expect(email?.html).toContain('Aria');
    expect(email?.text).toContain(message);
    const [audit] = await h.services.db
      .select({ metadata: schema.auditLog.metadataJson })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, 'specialist.inquiry_created'));
    expect(audit?.metadata).toMatchObject({ context: 'product', productId: ARIA, emailsQueued: 1 });
    // El texto libre del diseñador no va al audit.
    expect(JSON.stringify(audit?.metadata)).not.toContain('quickship');
    const notes = await h.services.db
      .select({ kind: schema.notifications.kind })
      .from(schema.notifications)
      .where(eq(schema.notifications.kind, 'specialist.inquiry_created'));
    expect(notes.length).toBeGreaterThan(0);

    // Bandeja del fabricante y "Marcar como respondida".
    const inbox = await ops().specialist.inbox({ limit: 50 });
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ status: 'open', message });
    expect(inbox[0]?.productName).toEqual(expect.stringMatching(/Aria/));
    const answered = await ops().specialist.markAnswered({ inquiryId: res.id });
    expect(answered.status).toBe('answered');
    expect((await ops().specialist.inbox({ limit: 50 }))[0]?.status).toBe('answered');
    // El dealer (sin vínculo con María) no la ve; el diseñador no tiene bandeja.
    expect(await dealer().specialist.inbox({ limit: 50 })).toEqual([]);
    await expectTRPCError(dealer().specialist.markAnswered({ inquiryId: res.id }), 'NOT_FOUND');
    await expectTRPCError(maria().specialist.inbox({ limit: 50 }), 'FORBIDDEN');
  });

  it('desde el carrito: contexto = la cotización; con dealer aprobado, también le llega', async () => {
    await h.services.db.insert(schema.designerLinks).values({
      designerId: SEED_IDS.designer,
      tenantId: SEED_IDS.dealer,
      status: 'approved',
      approvedAt: new Date('2026-02-01T12:00:00Z'),
    });
    const add = await maria().productSheet.addToQuote({
      productId: ARIA,
      quantity: 3,
      configuration: { selection: { upholstery: 'mesh', frameColor: 'black', 'x:grade': '' } },
    });
    const res = await maria().specialist.create({
      context: { kind: 'quote', quoteId: add.quoteId },
      message,
    });
    expect(res).toMatchObject({ routedToDealer: true, emailsQueued: 2 });
    const inbox = await dealer().specialist.inbox({ limit: 50 });
    expect(inbox[0]).toMatchObject({ quoteRef: add.quoteId.slice(0, 8).toUpperCase() });
    expect(await ops().specialist.inbox({ limit: 50 })).toHaveLength(1);
  });

  it('valida mensaje y contexto; una cotización ajena es NOT_FOUND', async () => {
    await expectTRPCError(
      maria().specialist.create({
        context: { kind: 'product', productId: ARIA },
        message: 'corto',
      }),
      'BAD_REQUEST',
    );
    await expectTRPCError(
      maria().specialist.create({
        context: { kind: 'quote', quoteId: SEED_IDS.product(1) },
        message,
      }),
      'NOT_FOUND',
    );
    await expectTRPCError(
      ops().specialist.create({ context: { kind: 'product', productId: ARIA }, message }),
      'FORBIDDEN',
    );
  });

  it('diseñador suspendido o producto borrado: no se crea la consulta', async () => {
    await h.services.db
      .update(schema.products)
      .set({ deletedAt: h.services.now() })
      .where(eq(schema.products.id, SEED_IDS.product(2)));
    await expectTRPCError(
      maria().specialist.create({
        context: { kind: 'product', productId: SEED_IDS.product(2) },
        message,
      }),
      'NOT_FOUND',
    );
    await h.services.db
      .update(schema.designers)
      .set({ status: 'suspended' })
      .where(eq(schema.designers.id, SEED_IDS.designer));
    await expectTRPCError(
      maria().specialist.create({ context: { kind: 'product', productId: ARIA }, message }),
      'FORBIDDEN',
    );
    expect(await h.services.db.select().from(schema.specialistInquiries)).toEqual([]);
  });

  it('cotización con un dealer que ya revocó el vínculo: no le llega la consulta', async () => {
    await h.services.db.insert(schema.designerLinks).values({
      designerId: SEED_IDS.designer,
      tenantId: SEED_IDS.dealer,
      status: 'approved',
      approvedAt: new Date('2026-02-01T12:00:00Z'),
    });
    const add = await maria().productSheet.addToQuote({
      productId: ARIA,
      quantity: 1,
      configuration: { selection: { upholstery: 'mesh', frameColor: 'black', 'x:grade': '' } },
    });
    await h.services.db
      .update(schema.quotes)
      .set({ dealerId: SEED_IDS.dealer })
      .where(eq(schema.quotes.id, add.quoteId));
    await h.services.db
      .update(schema.designerLinks)
      .set({ status: 'revoked' })
      .where(eq(schema.designerLinks.tenantId, SEED_IDS.dealer));
    const res = await maria().specialist.create({
      context: { kind: 'quote', quoteId: add.quoteId },
      message,
    });
    expect(res.routedToDealer).toBe(false);
    expect(await dealer().specialist.inbox({ limit: 50 })).toEqual([]);
  });

  it('límite: 10 consultas por hora por diseñador', async () => {
    for (let i = 0; i < 10; i++) {
      await maria().specialist.create({ context: { kind: 'product', productId: ARIA }, message });
    }
    await expectTRPCError(
      maria().specialist.create({ context: { kind: 'product', productId: ARIA }, message }),
      'TOO_MANY_REQUESTS',
    );
  });
});
