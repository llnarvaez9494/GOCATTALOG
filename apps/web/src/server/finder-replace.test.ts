import { AIError } from '@gocattalog/ai-provider';
import { and, eq, schema } from '@gocattalog/db';
import { SEED_IDS } from '@gocattalog/db/testing';
import { paddedBox } from '@gocattalog/domain';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MATCH_DEMO_TENANT_ID, matchDemoProductId, seedFinderMatchDemo } from './finder-match-demo';
import { composeReplacement } from './finder-replace';
import { handleSpacePhotoPut } from './space-photos';
import { createHarness, expectTRPCError, SEED_EMAILS, type Harness } from './testing/harness';

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
  await seedFinderMatchDemo(h.services.db);
});
afterEach(async () => {
  await h.close();
});

const maria = () => h.caller(h.tokenFor(SEED_EMAILS.designer));

const VELA = matchDemoProductId(1); // silla operativa de Meridian (4 variantes)
const ORBIT = matchDemoProductId(2);
const W = 320;
const H = 240;
const CHAIR_BOX = { x: 0.1, y: 0.4, width: 0.2, height: 0.4 };

/** Foto PNG real (degradado): permite comparar píxel a píxel fuera de la zona editada. */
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

async function readyPhoto() {
  const bytes = await photoPng();
  const intent = await maria().finder.createPhotoUpload({
    projectName: 'Oficina 3er piso',
    contentType: 'image/png',
    sizeBytes: bytes.length,
    originalName: 'oficina.png',
  });
  const res = await handleSpacePhotoPut(
    h.services,
    new Request(new URL(intent.upload.url, 'http://localhost'), {
      method: 'PUT',
      body: new Uint8Array(bytes),
      headers: { 'content-type': 'image/png' },
    }),
  );
  expect(res.status).toBe(200);
  const confirmed = await maria().finder.confirmPhotoUpload({ photoId: intent.photoId });
  await h.services.db
    .update(schema.spacePhotos)
    .set({
      detectionStatus: 'succeeded',
      detections: [
        {
          id: 'ai-1',
          label: 'task chair',
          category: 'task_seating',
          confidence: 0.93,
          box: CHAIR_BOX,
          source: 'ai',
        },
        {
          id: 'ai-2',
          label: 'plant',
          category: null,
          confidence: 0.8,
          box: { x: 0.7, y: 0.3, width: 0.1, height: 0.3 },
          source: 'ai',
        },
      ],
    })
    .where(eq(schema.spacePhotos.id, intent.photoId));
  return { photoId: intent.photoId, projectId: confirmed.photo.projectId, bytes };
}

const rawOf = async (bytes: Uint8Array) =>
  (await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true })).data;

async function storedRender(renderId: string) {
  const [r] = await h.services.db
    .select()
    .from(schema.finderRenders)
    .where(eq(schema.finderRenders.id, renderId));
  const bytes = r?.storageKey ? await h.services.spacePhotos.read(r.storageKey) : null;
  if (!r || !bytes) throw new Error('render sin archivo');
  return { row: r, bytes };
}

const aiCalls = () =>
  h.services.db
    .select({
      operation: schema.imageGenerations.operation,
      tenantId: schema.imageGenerations.tenantId,
      designerId: schema.imageGenerations.designerId,
      costUsd: schema.imageGenerations.costUsd,
      status: schema.imageGenerations.status,
    })
    .from(schema.imageGenerations)
    .where(and(eq(schema.imageGenerations.operation, 'replace_object')));

describe('finderReplace.start', () => {
  it('reemplaza la silla por un producto del catálogo: imagen nueva, costo registrado', async () => {
    const { photoId } = await readyPhoto();
    const out = await maria().finderReplace.start({ photoId, objectId: 'ai-1', productId: VELA });
    expect(out.product).toMatchObject({ id: VELA, name: 'Vela Mesh Task Chair' });
    expect(out.render).toMatchObject({
      attempt: 0,
      status: 'succeeded',
      error: null,
      savedAt: null,
    });
    expect(out.render?.viewUrl).toMatch(/^\/api\/space-photos\/file\?token=/);
    expect(out.regenerations).toEqual({ used: 0, limit: 3, remaining: 3 });

    const { row, bytes } = await storedRender(out.render?.id ?? '');
    expect(row.storageKey).toMatch(/\/render-[0-9a-f-]+\.png$/);
    expect([row.width, row.height]).toEqual([W, H]);
    expect(Number(row.costUsd)).toBeCloseTo(0.041, 4); // stub: máscara 0,001 + reemplazo 0,04
    expect((await sharp(bytes).metadata()).format).toBe('png');

    // Cada operación de IA quedó en image_generations, imputada al tenant del producto.
    const rows = await h.services.db.select().from(schema.imageGenerations);
    const ops = rows.map((r) => r.operation).sort();
    expect(ops).toEqual(['replace_object', 'segment_object']);
    for (const r of rows) {
      expect(r.tenantId).toBe(MATCH_DEMO_TENANT_ID);
      expect(r.status).toBe('succeeded');
    }
  });

  it('el resto de la foto queda intacto: fuera de la zona, píxel a píxel igual a la original', async () => {
    const { photoId, bytes: original } = await readyPhoto();
    const out = await maria().finderReplace.start({ photoId, objectId: 'ai-1', productId: VELA });
    const { bytes } = await storedRender(out.render?.id ?? '');
    const a = await rawOf(original);
    const b = await rawOf(bytes);
    const zone = paddedBox(CHAIR_BOX);
    const inside = (x: number, y: number) =>
      x >= Math.floor(zone.x * W) &&
      x < Math.ceil((zone.x + zone.width) * W) &&
      y >= Math.floor(zone.y * H) &&
      y < Math.ceil((zone.y + zone.height) * H);
    let outsideDiff = 0;
    let insideDiff = 0;
    let insideCount = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 3;
        const d =
          Math.abs((a[i] ?? 0) - (b[i] ?? 0)) +
          Math.abs((a[i + 1] ?? 0) - (b[i + 1] ?? 0)) +
          Math.abs((a[i + 2] ?? 0) - (b[i + 2] ?? 0));
        if (inside(x, y)) {
          insideDiff += d;
          insideCount++;
        } else outsideDiff += d;
      }
    }
    expect(outsideDiff).toBe(0); // paredes, monitores…: idénticos
    expect(insideDiff / insideCount).toBeGreaterThan(20); // la silla sí cambió
  });

  it('pedir otra vez el mismo reemplazo no genera ni cobra de nuevo', async () => {
    const { photoId } = await readyPhoto();
    const first = await maria().finderReplace.start({ photoId, objectId: 'ai-1', productId: VELA });
    const again = await maria().finderReplace.start({ photoId, objectId: 'ai-1', productId: VELA });
    expect(again.sessionId).toBe(first.sessionId);
    expect(again.render?.id).toBe(first.render?.id);
    expect(await aiCalls()).toHaveLength(1);
  });

  it('una variante del catálogo usa la imagen de esa variante', async () => {
    const { photoId } = await readyPhoto();
    const [v] = await h.services.db
      .select({ id: schema.productVariants.id })
      .from(schema.productVariants)
      .where(eq(schema.productVariants.productId, VELA))
      .limit(1);
    const out = await maria().finderReplace.start({
      photoId,
      objectId: 'ai-1',
      productId: VELA,
      variantId: v?.id,
    });
    expect(out.render?.status).toBe('succeeded');
  });
});

describe('solo productos del catálogo', () => {
  it('producto inexistente, en borrador o borrado → NOT_FOUND, sin llamar a la IA', async () => {
    const { photoId } = await readyPhoto();
    const start = (productId: string) =>
      maria().finderReplace.start({ photoId, objectId: 'ai-1', productId });
    await expectTRPCError(start('99999999-9999-4999-8999-999999999999'), 'NOT_FOUND');
    await h.services.db
      .update(schema.products)
      .set({ status: 'draft' })
      .where(eq(schema.products.id, ORBIT));
    await expectTRPCError(start(ORBIT), 'NOT_FOUND');
    await h.services.db
      .update(schema.products)
      .set({ deletedAt: new Date('2026-12-01T00:00:00Z') })
      .where(eq(schema.products.id, VELA));
    await expectTRPCError(start(VELA), 'NOT_FOUND');
    expect(await h.services.db.select().from(schema.imageGenerations)).toHaveLength(0);
    expect(await h.services.db.select().from(schema.finderRenders)).toHaveLength(0);
  });

  it('otra categoría, variante ajena, objeto sin categoría o URL del cliente → rechazado', async () => {
    const { photoId } = await readyPhoto();
    // Archivero (storage) en lugar de una silla operativa.
    await expectTRPCError(
      maria().finderReplace.start({ photoId, objectId: 'ai-1', productId: SEED_IDS.product(7) }),
      'BAD_REQUEST',
    );
    const [foreign] = await h.services.db
      .select({ id: schema.productVariants.id })
      .from(schema.productVariants)
      .where(eq(schema.productVariants.productId, ORBIT))
      .limit(1);
    await expectTRPCError(
      maria().finderReplace.start({
        photoId,
        objectId: 'ai-1',
        productId: VELA,
        variantId: foreign?.id,
      }),
      'BAD_REQUEST',
    );
    await expectTRPCError(
      maria().finderReplace.start({ photoId, objectId: 'ai-2', productId: VELA }),
      'PRECONDITION_FAILED',
    );
    await expectTRPCError(
      maria().finderReplace.start({
        photoId,
        objectId: 'ai-1',
        productId: VELA,
        // @ts-expect-error: el esquema es estricto; la imagen nunca viene del cliente.
        productImageUrl: 'https://evil.example.com/silla.png',
      }),
      'BAD_REQUEST',
    );
    expect(await h.services.db.select().from(schema.imageGenerations)).toHaveLength(0);
  });
});

describe('regeneraciones y guardado', () => {
  it('Free: 3 regeneraciones por sesión, la 4ª queda bloqueada (modal Premium)', async () => {
    const { photoId } = await readyPhoto();
    const s = await maria().finderReplace.start({ photoId, objectId: 'ai-1', productId: VELA });
    const seen = new Set<string>();
    seen.add((await storedRender(s.render?.id ?? '')).row.storageKey ?? '');
    for (let n = 1; n <= 3; n++) {
      const r = await maria().finderReplace.regenerate({ sessionId: s.sessionId });
      expect(r.render).toMatchObject({ attempt: n, status: 'succeeded' });
      expect(r.regenerations).toEqual({ used: n, limit: 3, remaining: 3 - n });
      seen.add((await storedRender(r.render?.id ?? '')).row.storageKey ?? '');
    }
    expect(seen.size).toBe(4); // cada regeneración es una imagen nueva (no el cache)
    await expectTRPCError(
      maria().finderReplace.regenerate({ sessionId: s.sessionId }),
      'FORBIDDEN',
    );
    expect(await h.services.db.select().from(schema.finderRenders)).toHaveLength(4);
    expect(await aiCalls()).toHaveLength(4); // 1 reemplazo + 3 regeneraciones, cada una con costo
  });

  it('Premium no tiene tope; una regeneración fallida no consume la bolsa', async () => {
    const { photoId } = await readyPhoto();
    const s = await maria().finderReplace.start({ photoId, objectId: 'ai-1', productId: VELA });

    const real = h.services.finderReplacer;
    h.services.finderReplacer = {
      ...real,
      generate: () => Promise.reject(new AIError('AI_PROVIDER_ERROR', 'FLUX caído')),
    };
    const failed = await maria().finderReplace.regenerate({ sessionId: s.sessionId });
    expect(failed.render).toMatchObject({ status: 'failed', error: 'provider' });
    expect(failed.regenerations.used).toBe(0);
    h.services.finderReplacer = real;

    await h.services.db
      .update(schema.designers)
      .set({ premiumStatus: 'premium' })
      .where(eq(schema.designers.id, SEED_IDS.designer));
    for (let n = 0; n < 4; n++) {
      await maria().finderReplace.regenerate({ sessionId: s.sessionId });
    }
    const last = await maria().finderReplace.get({ sessionId: s.sessionId });
    expect(last.premium).toBe(true);
    expect(last.regenerations).toEqual({ used: 4, limit: null, remaining: null });
  });

  it('"Guardar en el proyecto" lo deja en el histórico del diseñador', async () => {
    const { photoId, projectId } = await readyPhoto();
    const s = await maria().finderReplace.start({ photoId, objectId: 'ai-1', productId: VELA });
    expect(await maria().finderReplace.history({ projectId })).toEqual([]);
    const saved = await maria().finderReplace.save({ renderId: s.render?.id ?? '' });
    expect(saved?.savedAt).toBe(h.clock.now.toISOString());
    const history = await maria().finderReplace.history({ projectId });
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      photoId,
      product: { id: VELA, name: 'Vela Mesh Task Chair' },
      render: { id: s.render?.id, status: 'succeeded' },
    });
    expect(history[0]?.render?.viewUrl).toBeTruthy();
    // Idempotente: guardar dos veces no duplica.
    await maria().finderReplace.save({ renderId: s.render?.id ?? '' });
    expect(await maria().finderReplace.history({ projectId })).toHaveLength(1);
  });
});

describe('composeReplacement', () => {
  it('JPEG: fuera de la zona solo hay ruido de compresión; el borde suave no sale de la caja', async () => {
    const original = await sharp({
      create: { width: 200, height: 100, channels: 3, background: { r: 200, g: 180, b: 160 } },
    })
      .jpeg({ quality: 95 })
      .toBuffer();
    const generated = await sharp({
      create: { width: 64, height: 48, channels: 3, background: { r: 10, g: 20, b: 30 } },
    })
      .png()
      .toBuffer();
    const box = { x: 0.25, y: 0.2, width: 0.5, height: 0.6 };
    const out = await composeReplacement({ original, generated, box });
    expect(out.contentType).toBe('image/jpeg');
    expect([out.width, out.height]).toEqual([200, 100]);
    const raw = await rawOf(out.bytes);
    const px = (x: number, y: number) => raw[(y * 200 + x) * 3] ?? 0;
    expect(Math.abs(px(5, 5) - 200)).toBeLessThanOrEqual(3); // esquina: original
    expect(Math.abs(px(100, 50) - 10)).toBeLessThanOrEqual(3); // centro de la caja: generado
  });
});
