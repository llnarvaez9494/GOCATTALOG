import { AIError } from '@gocattalog/ai-provider';
import { eq, schema } from '@gocattalog/db';
import { SEED_IDS } from '@gocattalog/db/testing';
import { paddedBox, type NormalizedBox } from '@gocattalog/domain';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MATCH_DEMO_TENANT_ID, matchDemoProductId, seedFinderMatchDemo } from './finder-match-demo';
import type { FinderReplacer } from './finder-replace';
import { handleSpacePhotoPut } from './space-photos';
import { createHarness, expectTRPCError, SEED_EMAILS, type Harness } from './testing/harness';

let h: Harness;
/** Lo que recibió la IA en cada edición de chat (instrucción y zona). */
let calls: Parameters<FinderReplacer['chatEdit']>[0][];
beforeEach(async () => {
  h = await createHarness();
  await seedFinderMatchDemo(h.services.db);
  calls = [];
  const real = h.services.finderReplacer;
  h.services.finderReplacer = {
    ...real,
    chatEdit: (input) => {
      calls.push(input);
      return real.chatEdit(input);
    },
  };
});
afterEach(async () => {
  await h.close();
});

const maria = () => h.caller(h.tokenFor(SEED_EMAILS.designer));
const VELA = matchDemoProductId(1);
const W = 320;
const H = 240;
const CHAIR_BOX = { x: 0.1, y: 0.4, width: 0.2, height: 0.4 };
const TABLE_BOX = { x: 0.35, y: 0.5, width: 0.25, height: 0.3 };
const FAR_TABLE_BOX = { x: 0.8, y: 0.1, width: 0.15, height: 0.15 };

async function photoPng() {
  const raw = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      raw[i] = Math.round((x / W) * 255);
      raw[i + 1] = Math.round((y / H) * 255);
      raw[i + 2] = 128;
    }
  }
  return new Uint8Array(
    await sharp(raw, { raw: { width: W, height: H, channels: 3 } })
      .png()
      .toBuffer(),
  );
}

/** Foto con una silla (la que se reemplaza), una mesa al lado y otra mesa lejos. */
async function replaced() {
  const bytes = await photoPng();
  const intent = await maria().finder.createPhotoUpload({
    projectName: 'Oficina',
    contentType: 'image/png',
    sizeBytes: bytes.length,
    originalName: 'oficina.png',
  });
  await handleSpacePhotoPut(
    h.services,
    new Request(new URL(intent.upload.url, 'http://localhost'), {
      method: 'PUT',
      body: new Uint8Array(bytes),
      headers: { 'content-type': 'image/png' },
    }),
  );
  await maria().finder.confirmPhotoUpload({ photoId: intent.photoId });
  const det = (id: string, label: string, category: string | null, box: NormalizedBox) => ({
    id,
    label,
    category,
    confidence: 0.9,
    box,
    source: 'ai' as const,
  });
  await h.services.db
    .update(schema.spacePhotos)
    .set({
      detectionStatus: 'succeeded',
      detections: [
        det('ai-1', 'task chair', 'task_seating', CHAIR_BOX),
        det('ai-2', 'table', 'meeting_table', TABLE_BOX),
        det('ai-3', 'desk', 'private_office_desk', FAR_TABLE_BOX),
      ],
    })
    .where(eq(schema.spacePhotos.id, intent.photoId));
  return maria().finderReplace.start({
    photoId: intent.photoId,
    objectId: 'ai-1',
    productId: VELA,
  });
}

const chat = (sessionId: string, message: string) =>
  maria().finderReplace.chat({ sessionId, message });

const ops = async () =>
  (await h.services.db.select().from(schema.imageGenerations)).map((r) => r.operation);

async function renderBytes(renderId: string | undefined) {
  const [r] = await h.services.db
    .select()
    .from(schema.finderRenders)
    .where(eq(schema.finderRenders.id, renderId ?? ''));
  const bytes = r?.storageKey ? await h.services.spacePhotos.read(r.storageKey) : null;
  if (!r || !bytes) throw new Error('render sin archivo');
  return { row: r, raw: (await sharp(bytes).removeAlpha().raw().toBuffer()) as Buffer };
}

describe('finderReplace.chat: intenciones aceptadas', () => {
  it('"cambia la tela a gris": edita solo la zona del objeto, nueva imagen, costo chat_edit, -1 regeneración', async () => {
    const s = await replaced();
    const before = await renderBytes(s.render?.id);
    const r = await chat(s.sessionId, 'Cambia la tela a gris');

    expect(r.message).toMatchObject({
      outcome: 'applied',
      intent: 'change_color',
      params: { intent: 'change_color', color: 'gray', material: 'fabric' },
    });
    expect(r.action).toBeNull();
    expect(r.session.render).toMatchObject({ status: 'succeeded', kind: 'chat', attempt: 1 });
    expect(r.session.render?.id).not.toBe(s.render?.id);
    expect(r.message.renderId).toBe(r.session.render?.id);
    expect(r.session.regenerations).toEqual({ used: 1, limit: 3, remaining: 2 });

    // La IA recibió la plantilla (no el texto libre), el producto y la zona con margen.
    expect(calls).toHaveLength(1);
    expect(calls[0]?.instruction).toContain(
      'Change only the upholstery fabric of the "Vela Mesh Task Chair" (task chair) to gray fabric',
    );
    expect(calls[0]?.area).toEqual(paddedBox(CHAIR_BOX));
    expect(calls[0]?.productId).toBe(VELA);
    expect(calls[0]?.scope).toEqual({
      tenantId: MATCH_DEMO_TENANT_ID,
      designerId: SEED_IDS.designer,
    });

    // image_generations: la edición quedó como chat_edit (más su máscara), con costo.
    const chatRows = (await h.services.db.select().from(schema.imageGenerations)).filter(
      (g) => g.operation === 'chat_edit',
    );
    expect(chatRows).toHaveLength(1);
    expect(chatRows[0]).toMatchObject({ tenantId: MATCH_DEMO_TENANT_ID, status: 'succeeded' });
    expect(Number(chatRows[0]?.costUsd)).toBeGreaterThan(0);

    // Se edita sobre la imagen actual: fuera de la zona, idéntica al render anterior.
    const after = await renderBytes(r.session.render?.id);
    const zone = paddedBox(CHAIR_BOX);
    let outside = 0;
    let inside = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 3;
        const d = Math.abs((before.raw[i] ?? 0) - (after.raw[i] ?? 0));
        const inZone =
          x >= Math.floor(zone.x * W) &&
          x < Math.ceil((zone.x + zone.width) * W) &&
          y >= Math.floor(zone.y * H) &&
          y < Math.ceil((zone.y + zone.height) * H);
        if (inZone) inside += d;
        else outside += d;
      }
    }
    expect(outside).toBe(0);
    expect(inside).toBeGreaterThan(0);
  });

  it('"muévela a la derecha" mueve la caja; la siguiente edición usa la nueva posición', async () => {
    const s = await replaced();
    const moved = await chat(s.sessionId, 'Muévela a la derecha');
    expect(moved.message.outcome).toBe('applied');
    const [row] = await h.services.db
      .select({ box: schema.finderRenders.box })
      .from(schema.finderRenders)
      .where(eq(schema.finderRenders.id, moved.session.render?.id ?? ''));
    expect(row?.box?.x).toBeCloseTo(0.22);
    await chat(s.sessionId, 'hazla azul');
    expect(calls[1]?.area).toEqual(paddedBox({ ...CHAIR_BOX, x: 0.22 }));
  });

  it('"hazla más grande" y "quita la mesa de al lado" (la mesa más cercana, no la lejana)', async () => {
    const s = await replaced();
    expect((await chat(s.sessionId, 'Hazla más grande')).message.outcome).toBe('applied');
    const r = await chat(s.sessionId, 'Quita la mesa de al lado');
    expect(r.message).toMatchObject({ outcome: 'applied', intent: 'remove_object' });
    expect(calls[1]?.area).toEqual(paddedBox(TABLE_BOX));
    expect(calls[1]?.instruction).toContain('Remove the table inside the mask');
  });

  it('"muéstrame otra opción" vuelve a los resultados: sin IA y sin consumir', async () => {
    const s = await replaced();
    const r = await chat(s.sessionId, 'Muéstrame otra opción');
    expect(r.message).toMatchObject({ outcome: 'navigate', intent: 'other_option' });
    expect(r.action).toBe('back_to_results');
    expect(r.session.regenerations.used).toBe(0);
    expect(calls).toHaveLength(0);
  });
});

describe('finderReplace.chat: fuera del set y límites', () => {
  it('"rediseña la sala en estilo nórdico" se rechaza: sin IA, sin costo, sin consumo', async () => {
    const s = await replaced();
    const opsBefore = await ops();
    const r = await chat(s.sessionId, 'Rediseña la sala en estilo nórdico');
    expect(r.message).toMatchObject({ outcome: 'rejected', reason: 'out_of_scope', intent: null });
    expect(r.session.regenerations.used).toBe(0);
    expect(r.session.render?.id).toBe(s.render?.id);
    expect(calls).toHaveLength(0);
    expect(await ops()).toEqual(opsBefore);
    // Quitar algo que no está en la foto tampoco llama a la IA.
    const sofa = await chat(s.sessionId, 'quita el sofá');
    expect(sofa.message).toMatchObject({ outcome: 'not_found', reason: 'target_not_found' });
    expect(calls).toHaveLength(0);
    // Todo queda en el historial del chat.
    const history = await maria().finderReplace.chatHistory({ sessionId: s.sessionId });
    expect(history.map((m) => m.outcome)).toEqual(['rejected', 'not_found']);
  });

  it('el contador baja con cada mensaje exitoso; agotado → REGENERATION_LIMIT (Free = 3)', async () => {
    const s = await replaced();
    const remaining: (number | null)[] = [];
    for (const m of ['hazla azul', 'hazla más pequeña', 'muévela a la izquierda']) {
      remaining.push((await chat(s.sessionId, m)).session.regenerations.remaining);
    }
    expect(remaining).toEqual([2, 1, 0]);
    await expectTRPCError(chat(s.sessionId, 'hazla roja'), 'FORBIDDEN', 'REGENERATION_LIMIT');
    // También comparte la bolsa con "Regenerar".
    await expectTRPCError(
      maria().finderReplace.regenerate({ sessionId: s.sessionId }),
      'FORBIDDEN',
      'REGENERATION_LIMIT',
    );
    expect(calls).toHaveLength(3);
    // Un mensaje rechazado sigue respondiendo (no gasta nada).
    expect((await chat(s.sessionId, 'diseña un logo')).message.outcome).toBe('rejected');
  });

  it('una edición que falla devuelve la regeneración', async () => {
    const s = await replaced();
    const real = h.services.finderReplacer;
    h.services.finderReplacer = {
      ...real,
      chatEdit: () => Promise.reject(new AIError('AI_PROVIDER_ERROR', 'FLUX caído')),
    };
    const r = await chat(s.sessionId, 'hazla verde');
    expect(r.message).toMatchObject({ outcome: 'failed', reason: 'provider' });
    expect(r.session.regenerations.used).toBe(0);
  });

  it('concurrencia: con 1 regeneración, dos mensajes simultáneos → solo uno se aplica', async () => {
    const s = await replaced();
    await chat(s.sessionId, 'hazla azul');
    await chat(s.sessionId, 'hazla roja');
    const results = await Promise.allSettled([
      chat(s.sessionId, 'hazla verde'),
      chat(s.sessionId, 'hazla negra'),
      chat(s.sessionId, 'hazla blanca'),
    ]);
    const applied = results.filter(
      (r) => r.status === 'fulfilled' && r.value.message.outcome === 'applied',
    );
    expect(applied).toHaveLength(1);
    for (const r of results.filter((x) => x.status === 'rejected')) {
      expect(String(r.reason)).toMatch(/REGENERATION_LIMIT|RENDER_IN_PROGRESS/);
    }
    const [session] = await h.services.db
      .select({ used: schema.finderReplaceSessions.regenerationsUsed })
      .from(schema.finderReplaceSessions)
      .where(eq(schema.finderReplaceSessions.id, s.sessionId));
    // Nunca pasa del tope y coincide con las ediciones aplicadas.
    expect(session?.used).toBe(3);
    expect((await ops()).filter((o) => o === 'chat_edit')).toHaveLength(3);
  });

  it('concurrencia con bolsa disponible: lo consumido coincide con lo aplicado', async () => {
    const s = await replaced();
    const results = await Promise.allSettled([
      chat(s.sessionId, 'hazla verde'),
      chat(s.sessionId, 'hazla negra'),
    ]);
    const applied = results.filter(
      (r) => r.status === 'fulfilled' && r.value.message.outcome === 'applied',
    ).length;
    const [session] = await h.services.db
      .select({ used: schema.finderReplaceSessions.regenerationsUsed })
      .from(schema.finderReplaceSessions)
      .where(eq(schema.finderReplaceSessions.id, s.sessionId));
    expect(applied).toBeGreaterThanOrEqual(1);
    expect(session?.used).toBe(applied);
  });

  it('Premium no tiene tope; la sesión de otro diseñador no existe para mí', async () => {
    const s = await replaced();
    await h.services.db
      .update(schema.designers)
      .set({ premiumStatus: 'premium' })
      .where(eq(schema.designers.id, SEED_IDS.designer));
    for (const m of ['hazla azul', 'hazla roja', 'hazla verde', 'hazla negra']) {
      expect((await chat(s.sessionId, m)).session.regenerations.remaining).toBeNull();
    }
    const email = 'otro@studio.example.com';
    await h.caller(null).auth.signUp({ email, password: 'Clave-larga-123' });
    h.auth.verify(email);
    await expectTRPCError(
      h
        .caller(h.tokenFor(email))
        .finderReplace.chat({ sessionId: s.sessionId, message: 'hazla azul' }),
      'NOT_FOUND',
    );
  });
});
