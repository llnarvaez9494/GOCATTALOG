import { eq, schema } from '@gocattalog/db';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { matchDemoProductId, seedFinderMatchDemo } from './finder-match-demo';
import { handleSpacePhotoFile, handleSpacePhotoPut } from './space-photos';
import { createHarness, expectTRPCError, SEED_EMAILS, type Harness } from './testing/harness';

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
  await seedFinderMatchDemo(h.services.db);
});
afterEach(async () => {
  await h.close();
});

const as = (email: string) => h.caller(h.tokenFor(email));
const maria = () => as(SEED_EMAILS.designer);
async function newDesigner(email: string) {
  await h.caller(null).auth.signUp({ email, password: 'Clave-larga-123' });
  h.auth.verify(email);
  return as(email);
}
const VELA = matchDemoProductId(1);
const ARC = matchDemoProductId(2);
const W = 320;
const H = 240;

async function jpeg(withExif = false) {
  const raw = Buffer.alloc(W * H * 3, 120);
  let img = sharp(raw, { raw: { width: W, height: H, channels: 3 } }).jpeg();
  if (withExif) img = img.withExif({ IFD0: { Copyright: 'GPS-SECRETO' } });
  return new Uint8Array(await img.toBuffer());
}

async function put(url: string, bytes: Uint8Array, contentType = 'image/jpeg') {
  const res = await handleSpacePhotoPut(
    h.services,
    new Request(new URL(url, 'http://localhost'), {
      method: 'PUT',
      body: new Uint8Array(bytes),
      headers: { 'content-type': contentType },
    }),
  );
  expect(res.status).toBeLessThan(300);
}

/** Sube una imagen de inspiración al tablero y la deja lista. */
async function uploadImage(boardId: string, bytes?: Uint8Array) {
  const data = bytes ?? (await jpeg());
  const intent = await maria().boards.createImageUpload({
    boardId,
    contentType: 'image/jpeg',
    sizeBytes: data.length,
    originalName: 'inspiracion.jpg',
  });
  await put(intent.upload.url, data);
  return maria().boards.confirmImageUpload({ imageId: intent.photoId });
}

/** Un render del Finder guardado en el histórico (reemplazo + "Guardar en el proyecto"). */
async function savedRender() {
  const bytes = await jpeg();
  const intent = await maria().finder.createPhotoUpload({
    projectName: 'Oficina',
    contentType: 'image/jpeg',
    sizeBytes: bytes.length,
    originalName: 'oficina.jpg',
  });
  await put(intent.upload.url, bytes);
  await maria().finder.confirmPhotoUpload({ photoId: intent.photoId });
  await h.services.db
    .update(schema.spacePhotos)
    .set({
      detectionStatus: 'succeeded',
      detections: [
        {
          id: 'ai-1',
          label: 'task chair',
          category: 'task_seating',
          confidence: 0.9,
          box: { x: 0.1, y: 0.4, width: 0.2, height: 0.4 },
          source: 'ai',
        },
      ],
    })
    .where(eq(schema.spacePhotos.id, intent.photoId));
  const s = await maria().finderReplace.start({
    photoId: intent.photoId,
    objectId: 'ai-1',
    productId: VELA,
  });
  const renderId = s.render?.id ?? '';
  await maria().finderReplace.save({ renderId });
  return renderId;
}

/** Recorre el JSON y junta todas las claves (para asegurar que no aparece ningún precio). */
function keysOf(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const v of value) keysOf(v, out);
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      out.add(k);
      keysOf(v, out);
    }
  }
  return out;
}

describe('boards: acceso', () => {
  it('sin sesión → UNAUTHORIZED; fabricante → FORBIDDEN', async () => {
    await expectTRPCError(h.caller(null).boards.list(), 'UNAUTHORIZED');
    await expectTRPCError(as(SEED_EMAILS.manufacturer).boards.list(), 'FORBIDDEN');
  });
});

describe('boards: crear, secciones, pines y persistencia', () => {
  it('tablero con secciones, producto, imagen subida e imagen IA; todo persiste al releer', async () => {
    const board = await maria().boards.create({
      name: 'Oficina Lumen',
      description: 'Mood board planta 3',
      isPublic: false,
    });
    expect(board).toMatchObject({ name: 'Oficina Lumen', isPublic: false });
    expect(board.sharePath).toMatch(/^\/board\/[A-Za-z0-9_-]{32}$/);

    const sillas = await maria().boards.createSection({ boardId: board.id, name: 'Sillas' });
    const telas = await maria().boards.createSection({ boardId: board.id, name: 'Telas' });
    const p1 = await maria().boards.addPin({
      type: 'product',
      boardId: board.id,
      productId: VELA,
      sectionId: sillas.id,
      notes: 'para la sala de juntas',
    });
    const p2 = await maria().boards.addPin({
      type: 'product',
      boardId: board.id,
      productId: ARC,
      sectionId: sillas.id,
    });
    const image = await uploadImage(board.id);
    const p3 = await maria().boards.addPin({
      type: 'external_image',
      imageId: image.image.id,
      sectionId: telas.id,
    });
    const renderId = await savedRender();
    const ai = await maria().boards.aiImages();
    expect(ai.map((a) => a.renderId)).toContain(renderId);
    const p4 = await maria().boards.addPin({ type: 'ai_generation', boardId: board.id, renderId });

    // Doble clic: el mismo producto no se duplica.
    const again = await maria().boards.addPin({
      type: 'product',
      boardId: board.id,
      productId: VELA,
    });
    expect(again).toMatchObject({ pinId: p1.pinId, created: false });

    // Otra "sesión" (nuevo caller) relee: mismo orden, secciones y notas.
    const view = await as(SEED_EMAILS.designer).boards.get({ boardId: board.id });
    expect(view.sections.map((s) => s.name)).toEqual(['Sillas', 'Telas']);
    expect(view.pins.map((p) => [p.id, p.sectionId, p.type])).toEqual([
      [p1.pinId, sillas.id, 'product'],
      [p3.pinId, telas.id, 'external_image'],
      [p4.pinId, null, 'ai_generation'],
      [p2.pinId, sillas.id, 'product'],
    ]);
    const vela = view.pins.find((p) => p.id === p1.pinId);
    expect(vela).toMatchObject({
      title: 'Vela Mesh Task Chair',
      notes: 'para la sala de juntas',
      productId: VELA,
      available: true,
    });
    expect(vela?.imageUrl).toMatch(/main\.jpg$/);
    expect(view.pins.find((p) => p.id === p3.pinId)?.imageUrl).toMatch(
      /space-photos\/file\?token=/,
    );
    expect(JSON.stringify(view)).not.toMatch(/price|basePrice|currency/i);

    const list = await maria().boards.list();
    expect(list).toEqual([
      expect.objectContaining({ id: board.id, name: 'Oficina Lumen', pinCount: 4 }),
    ]);
    expect(list[0]?.coverUrl).toMatch(/main\.jpg$/);
    await maria().boards.setCover({ boardId: board.id, pinId: p3.pinId });
    expect((await maria().boards.list())[0]?.coverUrl).toMatch(/space-photos\/file/);
  });

  it('productos no publicados, sin acceso o renders ajenos/no guardados → NOT_FOUND', async () => {
    const board = await maria().boards.create({ name: 'B', isPublic: false });
    await h.services.db
      .update(schema.products)
      .set({ status: 'draft' })
      .where(eq(schema.products.id, ARC));
    await expectTRPCError(
      maria().boards.addPin({ type: 'product', boardId: board.id, productId: ARC }),
      'NOT_FOUND',
      'PRODUCT_NOT_AVAILABLE',
    );
    await expectTRPCError(
      maria().boards.addPin({
        type: 'ai_generation',
        boardId: board.id,
        renderId: crypto.randomUUID(),
      }),
      'NOT_FOUND',
      'RENDER_NOT_FOUND',
    );
  });

  it('subida: bytes que no son imagen se rechazan; la imagen guardada no conserva EXIF', async () => {
    const board = await maria().boards.create({ name: 'B', isPublic: false });
    const fake = new TextEncoder().encode('no soy una imagen, soy texto plano');
    const intent = await maria().boards.createImageUpload({
      boardId: board.id,
      contentType: 'image/jpeg',
      sizeBytes: fake.length,
    });
    await put(intent.upload.url, fake);
    await expectTRPCError(
      maria().boards.confirmImageUpload({ imageId: intent.photoId }),
      'BAD_REQUEST',
      'UNSUPPORTED_TYPE',
    );

    const withExif = await jpeg(true);
    expect((await sharp(withExif).metadata()).exif).toBeDefined();
    const ok = await uploadImage(board.id, withExif);
    const [row] = await h.services.db
      .select()
      .from(schema.boardImages)
      .where(eq(schema.boardImages.id, ok.image.id));
    const stored = await h.services.spacePhotos.read(row?.storageKey ?? '');
    expect(stored).not.toBeNull();
    expect((await sharp(stored ?? new Uint8Array()).metadata()).exif).toBeUndefined();
    expect(ok.image).toMatchObject({ width: W, height: H });
  });
});

describe('boards: orden', () => {
  async function boardWithThree() {
    const board = await maria().boards.create({ name: 'Orden', isPublic: false });
    const ids: string[] = [];
    for (const n of [1, 2, 3]) {
      const pin = await maria().boards.addPin({
        type: 'product',
        boardId: board.id,
        productId: matchDemoProductId(n),
      });
      ids.push(pin.pinId);
    }
    return { board, ids };
  }

  it('reordenar persiste; una lista vieja o ajena → CONFLICT ORDER_STALE', async () => {
    const { board, ids } = await boardWithThree();
    const [a = '', b = '', c = ''] = ids;
    await maria().boards.reorderPins({ boardId: board.id, sectionId: null, pinIds: [c, a, b] });
    const view = await maria().boards.get({ boardId: board.id });
    expect(view.pins.map((p) => p.id)).toEqual([c, a, b]);
    await expectTRPCError(
      maria().boards.reorderPins({ boardId: board.id, sectionId: null, pinIds: [a, b] }),
      'CONFLICT',
      'ORDER_STALE',
    );
    await expectTRPCError(
      maria().boards.reorderPins({
        boardId: board.id,
        sectionId: null,
        pinIds: [a, b, crypto.randomUUID()],
      }),
      'CONFLICT',
      'ORDER_STALE',
    );
  });

  it('mover a sección renumera origen y destino; borrar la sección devuelve sus pines', async () => {
    const { board, ids } = await boardWithThree();
    const [a = '', b = '', c = ''] = ids;
    const s = await maria().boards.createSection({ boardId: board.id, name: 'Sillas' });
    await maria().boards.movePin({ pinId: b, sectionId: s.id });
    await maria().boards.movePin({ pinId: a, sectionId: s.id, index: 0 });
    const rows = await h.services.db
      .select({
        id: schema.boardPins.id,
        s: schema.boardPins.sectionId,
        o: schema.boardPins.sortOrder,
      })
      .from(schema.boardPins)
      .where(eq(schema.boardPins.boardId, board.id));
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(a)).toMatchObject({ s: s.id, o: 0 });
    expect(byId.get(b)).toMatchObject({ s: s.id, o: 1 });
    expect(byId.get(c)).toMatchObject({ s: null, o: 0 });

    await maria().boards.deleteSection({ sectionId: s.id });
    const view = await maria().boards.get({ boardId: board.id });
    expect(view.sections).toEqual([]);
    expect(view.pins.map((p) => [p.id, p.sectionId])).toEqual([
      [c, null],
      [a, null],
      [b, null],
    ]);
  });

  it('eliminar pin de imagen subida borra también el archivo', async () => {
    const board = await maria().boards.create({ name: 'B', isPublic: false });
    const img = await uploadImage(board.id);
    const pin = await maria().boards.addPin({ type: 'external_image', imageId: img.image.id });
    const [row] = await h.services.db
      .select()
      .from(schema.boardImages)
      .where(eq(schema.boardImages.id, img.image.id));
    await maria().boards.deletePin({ pinId: pin.pinId });
    expect(await h.services.spacePhotos.read(row?.storageKey ?? '')).toBeNull();
    expect((await maria().boards.get({ boardId: board.id })).pins).toEqual([]);
  });
});

describe('boards: aislamiento entre diseñadores', () => {
  it('el tablero de otro diseñador no existe para mí', async () => {
    const board = await maria().boards.create({ name: 'Privado', isPublic: false });
    const section = await maria().boards.createSection({ boardId: board.id, name: 'Sillas' });
    const pin = await maria().boards.addPin({
      type: 'product',
      boardId: board.id,
      productId: VELA,
    });
    const other = await newDesigner('otro@studio.example.com');
    await expectTRPCError(other.boards.get({ boardId: board.id }), 'NOT_FOUND');
    await expectTRPCError(other.boards.update({ boardId: board.id, name: 'Mío' }), 'NOT_FOUND');
    await expectTRPCError(other.boards.delete({ boardId: board.id }), 'NOT_FOUND');
    await expectTRPCError(
      other.boards.addPin({ type: 'product', boardId: board.id, productId: ARC }),
      'NOT_FOUND',
    );
    await expectTRPCError(other.boards.deletePin({ pinId: pin.pinId }), 'NOT_FOUND');
    await expectTRPCError(other.boards.movePin({ pinId: pin.pinId, sectionId: null }), 'NOT_FOUND');
    await expectTRPCError(
      other.boards.setVisibility({ boardId: board.id, isPublic: true }),
      'NOT_FOUND',
    );
    // Mi sección no sirve para su tablero.
    const theirs = await other.boards.create({ name: 'Suyo', isPublic: false });
    await expectTRPCError(
      other.boards.addPin({
        type: 'product',
        boardId: theirs.id,
        productId: ARC,
        sectionId: section.id,
      }),
      'NOT_FOUND',
      'SECTION_NOT_FOUND',
    );
    expect(await other.boards.list()).toHaveLength(1);
  });
});

describe('boards: enlace público', () => {
  async function publicBoard() {
    await h.services.db
      .update(schema.products)
      .set({ basePrice: '1234.56' })
      .where(eq(schema.products.id, VELA));
    const board = await maria().boards.create({ name: 'Propuesta', isPublic: true });
    const s = await maria().boards.createSection({ boardId: board.id, name: 'Sillas' });
    const pin = await maria().boards.addPin({
      type: 'product',
      boardId: board.id,
      productId: VELA,
      sectionId: s.id,
      notes: 'margen 35% — no mostrar',
    });
    const img = await uploadImage(board.id);
    const imagePin = await maria().boards.addPin({ type: 'external_image', imageId: img.image.id });
    return { board, token: board.sharePath.split('/').pop() ?? '', pin, imagePin };
  }

  it('sin login: foto, nombre y "me gusta"; NINGÚN precio, margen, SKU ni nota interna', async () => {
    const { token, pin } = await publicBoard();
    const view = await h.caller(null).boards.publicView({ token });
    expect(view.name).toBe('Propuesta');
    expect(view.sections.map((s) => s.name)).toEqual(['Sillas']);
    expect(view.pins[0]).toMatchObject({ id: pin.pinId, title: 'Vela Mesh Task Chair', likes: 0 });

    const allowed = new Set([
      'name',
      'description',
      'sections',
      'pins',
      'id',
      'sectionId',
      'type',
      'title',
      'imageUrl',
      'width',
      'height',
      'likes',
      'likedByMe',
    ]);
    const keys = [...keysOf(view)];
    expect(keys.filter((k) => !allowed.has(k))).toEqual([]);
    expect(keys.join(' ')).not.toMatch(/price|cost|margin|currency|sku|tenant|notes|storage/i);
    const json = JSON.stringify(view);
    expect(json).not.toContain('1234.56');
    expect(json).not.toMatch(/margen|MS-VELA|Meridian/);

    // Las imágenes privadas llegan firmadas y se pueden abrir sin sesión.
    const signed = view.pins.find((p) => p.type === 'external_image')?.imageUrl ?? '';
    const res = handleSpacePhotoFile(h.services, new Request(new URL(signed, 'http://localhost')));
    expect(res.status).toBe(200);
  });

  it('privado, token desconocido o enlace regenerado → NOT_FOUND; un producto despublicado se oculta', async () => {
    const { board, token } = await publicBoard();
    await maria().boards.setVisibility({ boardId: board.id, isPublic: false });
    await expectTRPCError(h.caller(null).boards.publicView({ token }), 'NOT_FOUND');
    await maria().boards.setVisibility({ boardId: board.id, isPublic: true });
    expect((await h.caller(null).boards.publicView({ token })).pins).toHaveLength(2);

    await h.services.db
      .update(schema.products)
      .set({ deletedAt: new Date() })
      .where(eq(schema.products.id, VELA));
    expect((await h.caller(null).boards.publicView({ token })).pins).toHaveLength(1);

    const fresh = await maria().boards.regenerateShareLink({ boardId: board.id });
    await expectTRPCError(h.caller(null).boards.publicView({ token }), 'NOT_FOUND');
    const newToken = fresh.sharePath.split('/').pop() ?? '';
    expect(newToken).not.toBe(token);
    expect((await h.caller(null).boards.publicView({ token: newToken })).name).toBe('Propuesta');
    await expectTRPCError(h.caller(null).boards.publicView({ token: 'x'.repeat(32) }), 'NOT_FOUND');
  });

  it('"me gusta": un voto por visitante (idempotente), visible para el diseñador', async () => {
    const { board, token, pin } = await publicBoard();
    const v1 = crypto.randomUUID();
    const v2 = crypto.randomUUID();
    const anon = h.caller(null);
    await anon.boards.publicLike({ token, pinId: pin.pinId, viewerId: v1, liked: true });
    await anon.boards.publicLike({ token, pinId: pin.pinId, viewerId: v1, liked: true });
    const r = await anon.boards.publicLike({ token, pinId: pin.pinId, viewerId: v2, liked: true });
    expect(r).toEqual({ likes: 2, liked: true });
    const mine = await anon.boards.publicView({ token, viewerId: v1 });
    expect(mine.pins.find((p) => p.id === pin.pinId)).toMatchObject({ likes: 2, likedByMe: true });
    await anon.boards.publicLike({ token, pinId: pin.pinId, viewerId: v1, liked: false });
    const view = await maria().boards.get({ boardId: board.id });
    expect(view.pins.find((p) => p.id === pin.pinId)?.likes).toBe(1);

    await maria().boards.setVisibility({ boardId: board.id, isPublic: false });
    await expectTRPCError(
      anon.boards.publicLike({ token, pinId: pin.pinId, viewerId: v1, liked: true }),
      'NOT_FOUND',
    );
  });
});
