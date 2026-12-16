import { and, eq, schema, sql } from '@gocattalog/db';
import { SEED_IDS } from '@gocattalog/db/testing';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ASSET_LINK_PATH,
  ASSET_LINK_TTL_SECONDS,
  handleAssetLink,
  safeAssetTarget,
  signAssetLink,
  verifyAssetLink,
} from './asset-links';
import {
  createResendMailer,
  deliverPendingEmails,
  type Mailer,
  type OutgoingEmail,
} from './notify';
import { escapeHtml } from './quote-email';
import { createHarness, SEED_EMAILS, type Harness } from './testing/harness';

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(async () => {
  await h.close();
});

const maria = () => h.caller(h.tokenFor(SEED_EMAILS.designer));
const NB = SEED_IDS.manufacturer;
const ARIA = SEED_IDS.product(1);
const ARIA_BASE = { selection: { upholstery: 'mesh', frameColor: 'black', 'x:grade': '' } };
const contact = {
  name: 'María López',
  email: 'compras@studio-lumen.example.com',
  company: 'Studio Lumen',
  state: 'Jalisco',
};

const designerId = () => Promise.resolve(SEED_IDS.designer);

async function addAria(quantity: number) {
  return maria().productSheet.addToQuote({ productId: ARIA, quantity, configuration: ARIA_BASE });
}

async function png() {
  return new Uint8Array(
    await sharp({ create: { width: 8, height: 8, channels: 3, background: '#336699' } })
      .png()
      .toBuffer(),
  );
}

/** Un render guardado del Finder de María con ARIA (la sesión necesita una foto real). */
async function seedRender() {
  const designer = await designerId();
  const intent = await maria().finder.createPhotoUpload({
    projectName: 'Oficina',
    contentType: 'image/png',
    sizeBytes: 100,
    originalName: 'oficina.png',
  });
  const [product] = await h.services.db
    .select({ category: schema.products.officeCategory })
    .from(schema.products)
    .where(eq(schema.products.id, ARIA));
  const [session] = await h.services.db
    .insert(schema.finderReplaceSessions)
    .values({
      designerId: designer,
      photoId: intent.photoId,
      objectId: 'ai-1',
      objectLabel: 'task chair',
      officeCategory: product?.category ?? 'task_seating',
      box: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
      productId: ARIA,
    })
    .returning({ id: schema.finderReplaceSessions.id });
  const key = `${designer}/render-test.png`;
  const bytes = await png();
  await h.services.spacePhotos.put(key, bytes, 'image/png');
  await h.services.db.insert(schema.finderRenders).values({
    sessionId: session?.id ?? '',
    designerId: designer,
    attempt: 1,
    status: 'succeeded',
    storageKey: key,
    savedAt: h.services.now(),
  });
  return { key, bytes };
}

async function waitForEmails(count: number) {
  await vi.waitFor(
    () => {
      expect(h.sentEmails.length).toBeGreaterThanOrEqual(count);
    },
    { timeout: 5000 },
  );
}

const byTo = (to: string) => h.sentEmails.find((e) => e.to === to);

describe('correo de cotización (Prompt 22)', () => {
  it('al enviar: HTML con tabla, tier, renders adjuntos, links firmados y textos pendientes', async () => {
    const render = await seedRender();
    const add = await addAria(2);
    await maria().cart.setServiceTier({ quoteId: add.quoteId, serviceTier: 'white_glove' });
    // Un dato pendiente del producto (país de origen) y un board del proyecto.
    await h.t.db.execute(
      sql`update product_specs set status = 'pending', country_of_origin = null where product_id = ${ARIA}`,
    );
    const board = await maria().boards.create({ name: 'Oficina Lumen', isPublic: false });
    await h.t.db.execute(
      sql`update quotes set payload_json = jsonb_build_object('board_id', ${board.id}::text) where id = ${add.quoteId}`,
    );

    await maria().quotes.submitFormal({
      quoteId: add.quoteId,
      contact,
      // White glove: $300 + $25 × 2 = $350 → 1370 + 350.
      expectedTotal: '1720.00',
      locale: 'es',
    });
    await waitForEmails(2);

    const designer = byTo(SEED_EMAILS.designer);
    expect(designer?.subject).toMatch(/^Tu cotización #[0-9A-F]{8} con Northbeam/);
    const html = designer?.html ?? '';
    expect(html).toContain('data-testid="quote-table"');
    expect(html).toContain('Aria');
    expect(html).toContain('White Glove');
    expect(html).toContain('350,00');
    expect(html).toContain('1720,00');
    expect(html).toContain(ASSET_LINK_PATH);
    expect(html).toContain('El fabricante definirá este documento pronto.');
    expect(html).toContain('Algunos datos serán definidos por el manufacturer.');
    expect(html).toContain(`/boards/${board.id}`);
    expect(html).toContain('render-1.png');
    // Nunca el bloque interno del destinatario (datos del diseñador, Work Order, desglose).
    expect(html).not.toContain('Datos del diseñador');
    expect(html).not.toContain('Work Order');
    expect(html).not.toContain('por artículo ×');
    expect(designer?.text).toContain('Total: ');
    expect(designer?.attachments).toEqual([
      { filename: 'render-1.png', contentType: 'image/png', content: render.bytes },
    ]);

    // Destinatario = el fabricante (sin dealer), en su idioma (en-US) y con todo el detalle.
    const recipient = byTo('quotes@northbeam.example.com');
    expect(recipient?.subject).toMatch(/^New quote #[0-9A-F]{8} from /);
    const rhtml = recipient?.html ?? '';
    expect(rhtml).toContain('Logistics service requested: White Glove');
    expect(rhtml).toContain('Create a Work Order for the installer');
    expect(rhtml).toContain('Base $300.00 + $25.00 per item × 2');
    for (const value of Object.values(contact)) expect(rhtml).toContain(escapeHtml(value));
    expect(recipient?.attachments).toBeUndefined();

    // Audit: correo al diseñador y aviso al destinatario.
    const audit = await h.services.db
      .select({ action: schema.auditLog.action, metadata: schema.auditLog.metadataJson })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.targetId, add.quoteId));
    expect(audit.find((a) => a.action === 'quote.email_sent')?.metadata).toMatchObject({
      quote_id: add.quoteId,
      recipient_designer_id: await designerId(),
      attachments: 1,
      serviceTier: 'white_glove',
      boardLinked: true,
    });
    expect(audit.find((a) => a.action === 'quote.notification_sent')?.metadata).toMatchObject({
      routedTo: 'manufacturer',
      recipientTenantId: NB,
      emailQueued: true,
      workOrderRequested: true,
    });
    // Notificación en el panel para los usuarios del fabricante.
    const notes = await h.services.db
      .select({ payload: schema.notifications.payloadJson })
      .from(schema.notifications)
      .where(eq(schema.notifications.kind, 'quote.submitted'));
    expect(notes.length).toBeGreaterThan(0);
    expect(notes[0]?.payload).toMatchObject({ serviceTier: 'white_glove', serviceCost: '350.00' });
  });

  it('con dealer: el aviso va al dealer (es-MX) y drop-off no pide Work Order', async () => {
    const designer = await designerId();
    await h.services.db.insert(schema.designerLinks).values({
      designerId: designer,
      tenantId: SEED_IDS.dealer,
      status: 'approved',
      approvedAt: new Date('2026-02-01T12:00:00Z'),
    });
    const add = await addAria(1);
    await maria().quotes.submitFormal({ quoteId: add.quoteId, contact, expectedTotal: '685.00' });
    await waitForEmails(2);
    const dealer = byTo('hello@atlasdealers.example.com');
    expect(dealer?.subject).toMatch(/^Nueva cotización #/);
    expect(dealer?.html).toContain('Datos del diseñador');
    expect(dealer?.html).not.toContain('Servicio logístico solicitado');
    expect(dealer?.html).not.toContain('Work Order');
    // Sin idioma en el envío, el correo al diseñador sale en inglés.
    expect(byTo(SEED_EMAILS.designer)?.subject).toMatch(/^Your quote #/);
  });

  it('la compra directa (ordered) no manda el correo de cotización', async () => {
    const add = await addAria(2);
    await maria().quotes.purchase({
      quoteId: add.quoteId,
      contact,
      expectedTotal: '1370.00',
      payment: { method: 'simulated', token: 'sim_approved' },
    });
    const queued = await h.services.db
      .select({ template: schema.emailOutbox.template })
      .from(schema.emailOutbox)
      .where(sql`${schema.emailOutbox.template} like 'quote_%'`);
    expect(queued).toEqual([]);
    const audit = await h.services.db
      .select({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.targetId, add.quoteId),
          eq(schema.auditLog.action, 'quote.email_sent'),
        ),
      );
    expect(audit).toEqual([]);
  });

  it('escapa el HTML de los datos del diseñador', async () => {
    const add = await addAria(1);
    await maria().quotes.submitFormal({
      quoteId: add.quoteId,
      contact: { ...contact, company: '<script>alert(1)</script>' },
      expectedTotal: '685.00',
    });
    await waitForEmails(2);
    const html = byTo('quotes@northbeam.example.com')?.html ?? '';
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });
});

describe('links firmados a los assets (7 días)', () => {
  const now = new Date('2026-12-09T15:00:00Z');

  async function availableAsset() {
    const [asset] = await h.services.db
      .select({ id: schema.productAssets.id, fileUrl: schema.productAssets.fileUrl })
      .from(schema.productAssets)
      .where(
        and(eq(schema.productAssets.productId, ARIA), eq(schema.productAssets.status, 'available')),
      )
      .limit(1);
    if (!asset?.fileUrl) throw new Error('ARIA sin assets disponibles en el seed');
    return { id: asset.id, fileUrl: asset.fileUrl };
  }

  it('redirige al archivo dentro del plazo; vencido → 410; alterado → 404', async () => {
    const asset = await availableAsset();
    const expires = new Date(now.getTime() + ASSET_LINK_TTL_SECONDS * 1000);
    const token = signAssetLink(h.services.hashSecret, asset.id, expires);
    const ok = await handleAssetLink(h.services, token, 'https://app.gocattalog.test/x');
    expect(ok.status).toBe(302);
    expect(ok.headers.get('location')).toBe(
      new URL(asset.fileUrl, 'https://app.gocattalog.test/x').toString(),
    );

    const later = { ...h.services, now: () => new Date(expires.getTime() + 1) };
    expect((await handleAssetLink(later, token, 'https://app.gocattalog.test/x')).status).toBe(410);
    expect(verifyAssetLink(h.services.hashSecret, token, new Date(expires.getTime() - 1)).ok).toBe(
      true,
    );

    const tampered = `${token.slice(0, -2)}xx`;
    expect(
      (await handleAssetLink(h.services, tampered, 'https://app.gocattalog.test/x')).status,
    ).toBe(404);
    const otherSecret = signAssetLink('otro-secreto', asset.id, expires);
    expect(verifyAssetLink(h.services.hashSecret, otherSecret, now)).toEqual({
      ok: false,
      error: 'INVALID_TOKEN',
    });
  });

  it('producto despublicado o borrado: el link deja de servir aunque el token siga vigente', async () => {
    const asset = await availableAsset();
    const token = signAssetLink(h.services.hashSecret, asset.id, new Date(now.getTime() + 60_000));
    await h.services.db
      .update(schema.products)
      .set({ deletedAt: now })
      .where(eq(schema.products.id, ARIA));
    expect((await handleAssetLink(h.services, token, 'https://app.gocattalog.test/x')).status).toBe(
      404,
    );
  });

  it('el destino solo puede ser https o una ruta de la propia app', () => {
    const base = 'https://app.gocattalog.test/api/asset-links/t';
    expect(safeAssetTarget('https://cdn.example.com/a.pdf', base)).toBe(
      'https://cdn.example.com/a.pdf',
    );
    expect(safeAssetTarget('/files/a.pdf', base)).toBe('https://app.gocattalog.test/files/a.pdf');
    for (const bad of [
      '/\\\\evil.example/x',
      '//evil.example/x',
      'http://x.example/a',
      'javascript:alert(1)',
      'data:text/html,x',
    ]) {
      expect(safeAssetTarget(bad, base), bad).toBeNull();
    }
  });

  it('un asset que dejó de estar disponible ya no se sirve', async () => {
    const asset = await availableAsset();
    const token = signAssetLink(h.services.hashSecret, asset.id, new Date(now.getTime() + 60_000));
    await h.services.db
      .update(schema.productAssets)
      .set({ status: 'pending', fileUrl: null })
      .where(eq(schema.productAssets.id, asset.id));
    expect((await handleAssetLink(h.services, token, 'https://app.gocattalog.test/x')).status).toBe(
      404,
    );
  });
});

describe('envío: HTML y adjuntos', () => {
  it('Resend recibe html y los adjuntos en base64', async () => {
    const calls: { body: string }[] = [];
    const fakeFetch = ((_url: string, init: { body: string }) => {
      calls.push({ body: init.body });
      return Promise.resolve(new Response('{}', { status: 200 }));
    }) as unknown as typeof fetch;
    const mailer = createResendMailer({
      apiKey: 'test',
      from: 'no-reply@example.com',
      fetch: fakeFetch,
    });
    await mailer.send({
      to: 'a@example.com',
      subject: 'S',
      text: 'T',
      html: '<p>H</p>',
      attachments: [
        { filename: 'r.png', contentType: 'image/png', content: new Uint8Array([1, 2, 3]) },
      ],
    });
    expect(JSON.parse(calls[0]?.body ?? '{}')).toMatchObject({
      html: '<p>H</p>',
      attachments: [{ filename: 'r.png', content: 'AQID', content_type: 'image/png' }],
    });
  });

  it('un error al leer el adjunto deja el correo pendiente (reintento), no lo manda sin él', async () => {
    await h.services.db.insert(schema.emailOutbox).values({
      toEmail: 'y@example.com',
      template: 'quote_submitted_designer',
      payloadJson: {
        subject: 'S',
        text: 'T',
        html: '<p>H</p>',
        attachments: [{ key: 'a/b.png', filename: 'render-1.png', contentType: 'image/png' }],
      },
    });
    const sent: OutgoingEmail[] = [];
    const mailer: Mailer = {
      send: (e) => {
        sent.push(e);
        return Promise.resolve();
      },
    };
    const res = await deliverPendingEmails(h.services.db, mailer, h.services.now(), 20, {
      loadAttachment: () => Promise.reject(new Error('storage caído')),
    });
    expect(res).toEqual({ sent: 0, failed: 1 });
    expect(sent).toEqual([]);
    const [row] = await h.services.db
      .select({ status: schema.emailOutbox.status, attempts: schema.emailOutbox.attempts })
      .from(schema.emailOutbox)
      .where(eq(schema.emailOutbox.toEmail, 'y@example.com'));
    expect(row).toEqual({ status: 'pending', attempts: 1 });
  });

  it('un adjunto que ya no existe se omite y el correo sale igual', async () => {
    await h.services.db.insert(schema.emailOutbox).values({
      toEmail: 'x@example.com',
      template: 'quote_submitted_designer',
      payloadJson: {
        subject: 'S',
        text: 'T',
        html: '<p>H</p>',
        attachments: [{ key: 'no/existe.png', filename: 'render-1.png', contentType: 'image/png' }],
      },
    });
    const sent: OutgoingEmail[] = [];
    const mailer: Mailer = {
      send: (e) => {
        sent.push(e);
        return Promise.resolve();
      },
    };
    const res = await deliverPendingEmails(h.services.db, mailer, h.services.now(), 20, {
      loadAttachment: (k) => h.services.spacePhotos.read(k),
    });
    expect(res).toEqual({ sent: 1, failed: 0 });
    expect(sent[0]).toMatchObject({ to: 'x@example.com', html: '<p>H</p>' });
    expect(sent[0]?.attachments).toBeUndefined();
  });
});
