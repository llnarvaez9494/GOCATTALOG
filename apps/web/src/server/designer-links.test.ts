import { and, asc, eq, schema } from '@gocattalog/db';
import type { EvidenceItem, LinkProfile } from '@gocattalog/domain';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { handleEvidenceGet, handleEvidenceUpload } from './evidence';
import { deliverPendingEmails } from './notify';
import {
  createHarness,
  expectTRPCError,
  RIVAL,
  SEED_EMAILS,
  SEED_IDS,
  type Harness,
} from './testing/harness';

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(async () => {
  await h.close();
});

const NB = SEED_IDS.manufacturer;
const DAY = 24 * 60 * 60 * 1000;
const as = (email: string) => h.caller(h.tokenFor(email));

/** Diseñador nuevo registrado por su cuenta (auth.signUp) y con el correo verificado. */
async function newDesigner(email: string) {
  await h.caller(null).auth.signUp({ email, password: 'Clave-larga-123' });
  h.auth.verify(email);
  return as(email);
}

const profile: LinkProfile = {
  fullName: 'Alex Rivera',
  company: 'Arc Studio',
  website: 'https://arcstudio.example.com',
  practiceType: 'interior_design',
};
const membership: EvidenceItem = { type: 'membership', organization: 'IIDA', reference: 'M-1234' };
const portfolio: EvidenceItem = { type: 'portfolio', url: 'https://arcstudio.example.com/work' };
const license: EvidenceItem = { type: 'business_license', reference: 'BL-2026-77' };

async function linkOf(email: string) {
  const [row] = await h.t.db
    .select({ link: schema.designerLinks })
    .from(schema.designerLinks)
    .innerJoin(schema.designers, eq(schema.designers.id, schema.designerLinks.designerId))
    .innerJoin(schema.users, eq(schema.users.id, schema.designers.userId))
    .where(and(eq(schema.users.email, email), eq(schema.designerLinks.tenantId, NB)));
  return row?.link;
}
const events = (linkId: string) =>
  h.t.db
    .select()
    .from(schema.designerLinkEvents)
    .where(eq(schema.designerLinkEvents.linkId, linkId))
    .orderBy(asc(schema.designerLinkEvents.createdAt));
const audits = (action: string) =>
  h.t.db.select().from(schema.auditLog).where(eq(schema.auditLog.action, action));
const advance = (days: number) => {
  h.clock.now = new Date(h.clock.now.getTime() + days * DAY);
};

describe('directorio y requisitos', () => {
  it('solo lista tenants que pagan (suscripción activa) y muestra la política antes de enviar', async () => {
    const d = await newDesigner('alex@arcstudio.example.com');
    const dir = await d.designerLinks.directory();
    expect(dir.map((t) => t.id)).toEqual([NB]);
    expect(dir[0]).toMatchObject({ kind: 'manufacturer', linkStatus: null });

    const req = await d.designerLinks.requirements({ tenantId: NB });
    expect(req).toMatchObject({
      tenant: {
        approvalPolicy: 'auto_verified_domain',
        linkRequirements: 'basic_optional_evidence',
      },
      corporateDomain: true,
      eligibility: { allowed: true, attemptsLeft: 2 },
      link: null,
    });
    await expectTRPCError(d.designerLinks.requirements({ tenantId: SEED_IDS.dealer }), 'NOT_FOUND');
  });

  it('con "evidencia obligatoria" no se puede enviar sin credencial (y el intento queda auditado)', async () => {
    await as(SEED_EMAILS.manufacturer).designerLinks.updateSettings({
      approvalPolicy: 'auto_verified_domain',
      linkRequirements: 'evidence_required',
    });
    const d = await newDesigner('alex@arcstudio.example.com');
    await expectTRPCError(
      d.designerLinks.request({ tenantId: NB, profile, evidence: [portfolio] }),
      'BAD_REQUEST',
      'LINK_REQUIREMENTS_NOT_MET',
    );
    expect(await linkOf('alex@arcstudio.example.com')).toBeUndefined();
    const blocked = await audits('designer_link.request_blocked');
    expect(blocked[0]?.metadataJson).toMatchObject({ block: 'REQUIREMENTS_NOT_MET' });
    expect((await audits('designer_link.settings_updated')).length).toBe(1);
  });
});

describe('escenario 1: dominio corporativo + evidencia completa → aprobación automática', () => {
  it('queda aprobado al instante, con transiciones, auditoría, notificación y correo', async () => {
    const d = await newDesigner('alex@arcstudio.example.com');
    const res = await d.designerLinks.request({
      tenantId: NB,
      profile,
      evidence: [membership, portfolio],
    });
    expect(res).toMatchObject({
      status: 'approved',
      attempt: 1,
      evaluation: { decision: 'auto_approve', corporateDomain: true, evidenceComplete: true },
    });

    const link = await linkOf('alex@arcstudio.example.com');
    expect(link).toMatchObject({ status: 'approved', attempts: 1, approvedBy: null });
    expect(
      (await events(res.linkId)).map((e) => [e.fromStatus, e.action, e.toStatus, e.actorKind]),
    ).toEqual([
      ['none', 'request', 'pending', 'designer'],
      ['pending', 'auto_approve', 'approved', 'system'],
    ]);
    expect((await audits('designer_link.requested')).length).toBe(1);
    const auto = await audits('designer_link.auto_approved');
    expect(auto[0]).toMatchObject({ actorId: null, tenantId: NB, targetId: res.linkId });

    const notes = await as(SEED_EMAILS.manufacturer).notifications.list();
    expect(notes.items[0]).toMatchObject({ kind: 'designer_link.auto_approved' });
    const outbox = await h.t.db.select().from(schema.emailOutbox);
    expect(outbox.map((o) => [o.toEmail, o.template])).toContainEqual([
      'catalog@northbeam.example.com',
      'designer_link_auto_approved',
    ]);

    // Permisos resultantes: precio exacto y puede enviar cotización formal.
    const price = await d.catalog.priceView({ productId: SEED_IDS.product(1) });
    expect(price).toMatchObject({ visibility: 'exact', canSubmitFormalQuote: true });
  });
});

describe('escenario 2: correo genérico → revisión manual', () => {
  it('queda pendiente con plazo de 24 h y el tenant lo ve con todos los datos', async () => {
    const d = await newDesigner('jordan.designs@gmail.com');
    const res = await d.designerLinks.request({
      tenantId: NB,
      profile: { ...profile, fullName: 'Jordan Lee', company: 'Jordan Lee Design' },
      evidence: [membership, portfolio],
    });
    expect(res).toMatchObject({
      status: 'pending',
      evaluation: { decision: 'manual_review', reasons: ['generic_email_domain'] },
    });
    const link = await linkOf('jordan.designs@gmail.com');
    expect(link?.reviewDueAt?.toISOString()).toBe('2026-12-10T15:00:00.000Z');

    const inbox = await as(SEED_EMAILS.manufacturer).designerLinks.inbox();
    expect(inbox.counts.pending).toBe(1);
    expect(inbox.items[0]).toMatchObject({
      fullName: 'Jordan Lee',
      email: 'jordan.designs@gmail.com',
      emailDomain: 'gmail.com',
      company: 'Jordan Lee Design',
      website: 'https://arcstudio.example.com',
      practiceType: 'interior_design',
      corporateDomain: false,
      overdue: false,
      evidence: [membership, portfolio],
    });
    advance(2);
    expect((await as(SEED_EMAILS.manufacturer).designerLinks.inbox()).items[0]?.overdue).toBe(true);

    const notes = await as(SEED_EMAILS.manufacturer).notifications.list();
    expect(notes.items[0]?.kind).toBe('designer_link.requested');
    const outbox = await h.t.db.select().from(schema.emailOutbox);
    expect(outbox.map((o) => o.template)).toContain('designer_link_requested');

    // Sin vínculo aprobado: precio "desde" y cotización formal bloqueada.
    expect(await d.catalog.priceView({ productId: SEED_IDS.product(1) })).toMatchObject({
      visibility: 'from',
      canSubmitFormalQuote: false,
    });
    await expectTRPCError(d.catalog.productPrice({ productId: SEED_IDS.product(1) }), 'NOT_FOUND');

    // El tenant aprueba a mano.
    await as(SEED_EMAILS.manufacturer).designerLinks.approve({ linkId: res.linkId });
    expect((await events(res.linkId)).at(-1)).toMatchObject({
      action: 'approve',
      actorKind: 'tenant',
      actorId: SEED_IDS.manufacturerUser,
    });
    const after = await d.catalog.priceView({ productId: SEED_IDS.product(1) });
    expect(after.visibility).toBe('exact');
  });
});

describe('escenario 3: rechazo con motivo, re-solicitud corregida y tercer intento bloqueado', () => {
  it('2 intentos, 15 días entre intentos y corrección obligatoria', async () => {
    const email = 'sam@gmail.com';
    const d = await newDesigner(email);
    const mfg = as(SEED_EMAILS.manufacturer);
    const first = await d.designerLinks.request({ tenantId: NB, profile, evidence: [portfolio] });
    await mfg.designerLinks.reject({
      linkId: first.linkId,
      reasons: ['incomplete_evidence'],
      note: 'Adjunta tu licencia o membresía',
    });

    // El diseñador ve el motivo.
    const mine = await d.designerLinks.mine();
    expect(mine[0]).toMatchObject({
      status: 'rejected',
      rejectionCodes: ['incomplete_evidence'],
      rejectionReason: 'Adjunta tu licencia o membresía',
      eligibility: { allowed: false, block: 'TOO_SOON', attemptsLeft: 1 },
    });
    expect((await d.notifications.list()).items[0]?.kind).toBe('designer_link.rejected');

    // Antes de 15 días: bloqueado.
    await expectTRPCError(
      d.designerLinks.request({ tenantId: NB, profile, evidence: [portfolio, license] }),
      'PRECONDITION_FAILED',
      'LINK_TOO_SOON',
    );
    advance(15);
    // Sin corregir lo que faltó: bloqueado.
    await expectTRPCError(
      d.designerLinks.request({ tenantId: NB, profile, evidence: [portfolio] }),
      'BAD_REQUEST',
      'LINK_NOT_CORRECTED',
    );
    // Con la evidencia corregida: vuelve a revisión (intento 2).
    const second = await d.designerLinks.request({
      tenantId: NB,
      profile,
      evidence: [portfolio, license],
    });
    expect(second).toMatchObject({ linkId: first.linkId, status: 'pending', attempt: 2 });

    await mfg.designerLinks.reject({ linkId: first.linkId, reasons: ['unverifiable_credentials'] });
    advance(30);
    await expectTRPCError(
      d.designerLinks.request({
        tenantId: NB,
        profile,
        evidence: [portfolio, license, membership],
      }),
      'FORBIDDEN',
      'LINK_MAX_ATTEMPTS',
    );

    const link = await linkOf(email);
    expect(link).toMatchObject({ status: 'rejected', attempts: 2 });
    expect((await events(first.linkId)).map((e) => e.action)).toEqual([
      'request',
      'reject',
      're_request',
      'reject',
    ]);
    // Cada intento (incluidos los bloqueados) queda en audit_log.
    expect((await audits('designer_link.requested')).length).toBe(1);
    expect((await audits('designer_link.re_requested')).length).toBe(1);
    expect((await audits('designer_link.rejected')).length).toBe(2);
    expect(
      (await audits('designer_link.request_blocked')).map(
        (a) => (a.metadataJson as { block: string }).block,
      ),
    ).toEqual(['TOO_SOON', 'NOT_CORRECTED', 'MAX_ATTEMPTS']);
  });

  it('"Otro" sin texto es inválido; rechazar algo ya aprobado es CONFLICT', async () => {
    const d = await newDesigner('alex@arcstudio.example.com');
    const res = await d.designerLinks.request({
      tenantId: NB,
      profile,
      evidence: [membership, portfolio],
    });
    await expectTRPCError(
      as(SEED_EMAILS.manufacturer).designerLinks.reject({ linkId: res.linkId, reasons: ['other'] }),
      'BAD_REQUEST',
    );
    await expectTRPCError(
      as(SEED_EMAILS.manufacturer).designerLinks.reject({
        linkId: res.linkId,
        reasons: ['incomplete_evidence'],
      }),
      'CONFLICT',
      'LINK_INVALID_TRANSITION',
    );
  });
});

describe('escenario 4: rechazo definitivo (fraude)', () => {
  it('bloquea toda solicitud futura, también por invitación, y no expone la descripción', async () => {
    const email = 'fake@gmail.com';
    const d = await newDesigner(email);
    const mfg = as(SEED_EMAILS.manufacturer);
    const res = await d.designerLinks.request({ tenantId: NB, profile, evidence: [license] });
    await expectTRPCError(
      mfg.designerLinks.rejectDefinitively({
        linkId: res.linkId,
        fraudDescription: 'Licencia falsificada',
        // @ts-expect-error: la confirmación explícita es obligatoria
        confirm: false,
      }),
      'BAD_REQUEST',
    );
    await mfg.designerLinks.rejectDefinitively({
      linkId: res.linkId,
      fraudDescription: 'Licencia falsificada, verificado con el estado',
      confirm: true,
    });
    advance(60);
    await expectTRPCError(
      d.designerLinks.request({ tenantId: NB, profile, evidence: [license, membership] }),
      'FORBIDDEN',
      'LINK_DEFINITIVELY_REJECTED',
    );
    const invite = await mfg.designerLinks.invite({});
    const token = invite.url.split('/invite/')[1] ?? '';
    await expectTRPCError(
      d.designerLinks.acceptInvitation({ token, profile, evidence: [] }),
      'FORBIDDEN',
      'LINK_DEFINITIVELY_REJECTED',
    );
    const mine = await d.designerLinks.mine();
    expect(mine[0]).toMatchObject({
      status: 'definitively_rejected',
      rejectionReason: null,
      eligibility: { allowed: false, block: 'DEFINITIVELY_REJECTED' },
    });
    const last = (await events(res.linkId)).at(-1);
    expect(last).toMatchObject({
      action: 'reject_definitively',
      toStatus: 'definitively_rejected',
      reasonCodes: ['fraud'],
      actorId: SEED_IDS.manufacturerUser,
    });
    expect((await audits('designer_link.definitively_rejected')).length).toBe(1);
  });
});

describe('invitaciones', () => {
  it('por correo: encola el correo y crea el vínculo pendiente sin contar como intento', async () => {
    const mfg = as(SEED_EMAILS.manufacturer);
    const inv = await mfg.designerLinks.invite({ email: 'Invited@Studio-Nine.example.com' });
    const token = inv.url.split('/invite/')[1] ?? '';
    expect(inv.url.startsWith('https://app.gocattalog.test/invite/')).toBe(true);
    const outbox = await h.t.db.select().from(schema.emailOutbox);
    expect(outbox[0]).toMatchObject({
      toEmail: 'invited@studio-nine.example.com',
      template: 'designer_invitation',
    });
    // Otro diseñador no puede usarla.
    const other = await newDesigner('other@arcstudio.example.com');
    await expectTRPCError(other.designerLinks.invitation({ token }), 'NOT_FOUND');

    const d = await newDesigner('invited@studio-nine.example.com');
    expect(await d.designerLinks.invitation({ token })).toMatchObject({ tenantId: NB });
    const res = await d.designerLinks.acceptInvitation({ token, profile, evidence: [membership] });
    expect(res.status).toBe('pending');
    const link = await linkOf('invited@studio-nine.example.com');
    expect(link).toMatchObject({ source: 'invitation', attempts: 0, status: 'pending' });
    expect((await events(res.linkId))[0]).toMatchObject({
      fromStatus: 'none',
      action: 'accept_invitation',
      toStatus: 'pending',
    });
    // Un solo uso.
    await expectTRPCError(d.designerLinks.invitation({ token }), 'NOT_FOUND');
  });
});

describe('aislamiento y permisos', () => {
  it('otro tenant no ve ni decide; un diseñador no entra al panel', async () => {
    const d = await newDesigner('jordan@gmail.com');
    const res = await d.designerLinks.request({ tenantId: NB, profile, evidence: [] });
    const rival = as(RIVAL.email);
    expect((await rival.designerLinks.inbox()).items).toEqual([]);
    await expectTRPCError(rival.designerLinks.detail({ linkId: res.linkId }), 'NOT_FOUND');
    await expectTRPCError(
      rival.designerLinks.reject({ linkId: res.linkId, reasons: ['other'], note: 'x' }),
      'NOT_FOUND',
    );
    await expectTRPCError(d.designerLinks.inbox(), 'FORBIDDEN');
    await expectTRPCError(d.designerLinks.approve({ linkId: res.linkId }), 'FORBIDDEN');
    // El detalle del propio tenant trae intentos y línea de tiempo.
    const detail = await as(SEED_EMAILS.manufacturer).designerLinks.detail({ linkId: res.linkId });
    expect(detail.requests).toHaveLength(1);
    expect(detail.events.map((e) => e.action)).toEqual(['request']);
  });

  it('cotización formal: solo con vínculo aprobado', async () => {
    const d = await newDesigner('jordan@gmail.com');
    const [designer] = await h.t.db
      .select({ id: schema.designers.id })
      .from(schema.designers)
      .innerJoin(schema.users, eq(schema.users.id, schema.designers.userId))
      .where(eq(schema.users.email, 'jordan@gmail.com'));
    const [quote] = await h.t.db
      .insert(schema.quotes)
      .values({ designerId: designer?.id ?? '', tenantId: NB })
      .returning({ id: schema.quotes.id });
    const quoteId = quote?.id ?? '';
    await h.t.db.insert(schema.quoteItems).values({
      tenantId: NB,
      quoteId,
      productId: SEED_IDS.product(1),
      variantId: SEED_IDS.variant(1, 1),
      productName: 'Aria Task Chair',
      quantity: 1,
      unitPrice: '685.00',
    });
    const submit = {
      quoteId,
      contact: {
        name: 'Jordan Lee',
        email: 'jordan@gmail.com',
        company: 'Jordan Studio',
        state: 'NY',
      },
      expectedTotal: '685.00',
    };
    await expectTRPCError(d.quotes.submitFormal(submit), 'FORBIDDEN', 'QUOTE_LINK_REQUIRED');
    const res = await d.designerLinks.request({ tenantId: NB, profile, evidence: [] });
    await as(SEED_EMAILS.manufacturer).designerLinks.approve({ linkId: res.linkId });
    await expect(d.quotes.submitFormal(submit)).resolves.toMatchObject({
      id: quoteId,
      status: 'submitted',
      routedTo: 'manufacturer',
      dealerId: null,
    });
    // Un diseñador ajeno no la ve.
    await expectTRPCError(as(SEED_EMAILS.designer).quotes.submitFormal(submit), 'NOT_FOUND');
  });

  it('evidencia: solo el dueño y el tenant al que se envió pueden descargarla', async () => {
    await newDesigner('alex@arcstudio.example.com');
    const pdf = new TextEncoder().encode('%PDF-1.4\n% licencia de prueba\n');
    const form = new FormData();
    form.append('file', new File([pdf], 'licencia.pdf', { type: 'application/pdf' }));
    const upload = await handleEvidenceUpload(
      h.services,
      new Request('http://x/api/uploads/designer-evidence', {
        method: 'POST',
        headers: { authorization: `Bearer ${h.tokenFor('alex@arcstudio.example.com')}` },
        body: form,
      }),
    );
    expect(upload.status).toBe(200);
    const { fileId } = (await upload.json()) as { fileId: string };
    const get = (email: string) =>
      handleEvidenceGet(
        h.services,
        new Request(`http://x/api/designer-evidence/${fileId}`, {
          headers: { authorization: `Bearer ${h.tokenFor(email)}` },
        }),
        fileId,
      );
    expect((await get('alex@arcstudio.example.com')).status).toBe(200);
    expect((await get(SEED_EMAILS.manufacturer)).status).toBe(404);

    const d = as('alex@arcstudio.example.com');
    await d.designerLinks.request({
      tenantId: NB,
      profile,
      evidence: [{ type: 'business_license', fileId }],
    });
    expect((await get(SEED_EMAILS.manufacturer)).status).toBe(200);
    expect((await get(RIVAL.email)).status).toBe(404);
    // Un archivo ajeno no se puede adjuntar.
    const other = await newDesigner('other@arcstudio.example.com');
    await expectTRPCError(
      other.designerLinks.request({
        tenantId: NB,
        profile,
        evidence: [{ type: 'business_license', fileId }],
      }),
      'BAD_REQUEST',
      'LINK_EVIDENCE_FILE_NOT_FOUND',
    );
  });

  it('el envío de la bandeja de salida marca los correos enviados', async () => {
    const d = await newDesigner('jordan@gmail.com');
    await d.designerLinks.request({ tenantId: NB, profile, evidence: [] });
    if (!h.services.mailer) throw new Error('sin mailer');
    await deliverPendingEmails(h.t.db, h.services.mailer, h.clock.now);
    const rows = await h.t.db.select().from(schema.emailOutbox);
    expect(rows.every((r) => r.status === 'sent')).toBe(true);
    expect(h.sentEmails.some((m) => m.to === 'catalog@northbeam.example.com')).toBe(true);
  });
});
