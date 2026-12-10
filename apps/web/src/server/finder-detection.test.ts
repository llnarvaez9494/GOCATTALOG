import { AIError, type DetectedObject } from '@gocattalog/ai-provider';
import { eq, schema } from '@gocattalog/db';
import {
  GENERIC_DETECTION_VOCABULARY,
  OFFICE_DETECTION_VOCABULARY,
  type PhotoDetection,
} from '@gocattalog/domain';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { detectFurniture, storageNameSlug, type FinderDetector } from './finder-detection';
import { handleSpacePhotoPut } from './space-photos';
import { createHarness, expectTRPCError, SEED_EMAILS, type Harness } from './testing/harness';

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(async () => {
  await h.close();
});

const as = (email: string) => h.caller(h.tokenFor(email));
const maria = () => as(SEED_EMAILS.designer);

/** JPEG mínimo con un marcador SOF0 de 4000×3000. */
const JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x0b, 0xb8, 0x0f,
  0xa0, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9,
]);

/** Sube una foto "lista" con ese nombre original (el stub decide por el nombre). */
async function readyPhoto(originalName = 'oficina-open-plan.jpg') {
  const intent = await maria().finder.createPhotoUpload({
    projectName: 'Open plan',
    contentType: 'image/jpeg',
    sizeBytes: JPEG.length,
    originalName,
  });
  const res = await handleSpacePhotoPut(
    h.services,
    new Request(new URL(intent.upload.url, 'http://localhost'), {
      method: 'PUT',
      body: new Uint8Array(JPEG),
      headers: { 'content-type': 'image/jpeg' },
    }),
  );
  expect(res.status).toBe(200);
  await maria().finder.confirmPhotoUpload({ photoId: intent.photoId });
  return intent.photoId;
}

const obj = (label: string, confidence: number | null, x = 0.1): DetectedObject => ({
  label,
  confidence,
  category: null,
  boundingBox: { x, y: 0.2, width: 0.2, height: 0.3 },
});

/** Detector falso: responde por vocabulario (oficina / genérico) y registra las llamadas. */
function fakeDetector(answers: {
  office?: DetectedObject[];
  generic?: DetectedObject[];
  fail?: Error;
  delayMs?: number;
  timeoutMs?: number;
}): FinderDetector & { calls: { imageUrl: string; labels: readonly string[] }[] } {
  const calls: { imageUrl: string; labels: readonly string[] }[] = [];
  return {
    provider: 'fake',
    timeoutMs: answers.timeoutMs ?? 1000,
    calls,
    async detectObjects(_designerId, imageUrl, labels) {
      calls.push({ imageUrl, labels });
      if (answers.delayMs) await new Promise((r) => setTimeout(r, answers.delayMs));
      if (answers.fail) throw answers.fail;
      return labels.includes('task chair') ? (answers.office ?? []) : (answers.generic ?? []);
    },
  };
}

describe('detectFurniture: vocabulario y fallback', () => {
  it('pasa el vocabulario de oficina completo y mapea categorías', async () => {
    const d = fakeDetector({
      office: [
        { ...obj('task chair', 0.94), category: 'task_seating' },
        { ...obj('benching system', 0.81, 0.5), category: 'benching' },
      ],
    });
    const r = await detectFurniture(d, 'des', 'https://x/p.jpg');
    expect(d.calls).toHaveLength(1);
    expect(d.calls[0]?.labels).toEqual(OFFICE_DETECTION_VOCABULARY);
    expect(r.vocabulary).toBe('office');
    expect(r.objects.map((o) => [o.id, o.label, o.category, o.source])).toEqual([
      ['ai-1', 'task chair', 'task_seating', 'ai'],
      ['ai-2', 'benching system', 'benching', 'ai'],
    ]);
  });

  it('descarta confianza < 0,3 y recorta cajas que se salen de la foto', async () => {
    const d = fakeDetector({
      office: [
        obj('task chair', 0.2),
        { ...obj('workstation', 0.7), boundingBox: { x: 0.9, y: -0.1, width: 0.4, height: 0.5 } },
      ],
    });
    const r = await detectFurniture(d, 'des', 'https://x/p.jpg');
    expect(r.objects).toHaveLength(1);
    expect(r.objects[0]?.box).toEqual({ x: 0.9, y: 0, width: 0.1, height: 0.5 });
  });

  it('foto residencial: solo muebles "de casa" → repite con el vocabulario genérico', async () => {
    const d = fakeDetector({
      office: [obj('sofa', 0.9)],
      generic: [obj('sofa', 0.92), obj('bed', 0.88, 0.5), obj('table', 0.7, 0.3)],
    });
    const r = await detectFurniture(d, 'des', 'https://x/casa.jpg');
    expect(d.calls.map((c) => c.labels)).toEqual([
      OFFICE_DETECTION_VOCABULARY,
      GENERIC_DETECTION_VOCABULARY,
    ]);
    expect(r.vocabulary).toBe('generic');
    expect(r.objects.map((o) => o.label)).toEqual(['sofa', 'bed', 'table']);
  });

  it('sin nada en ninguna pasada → lista vacía (la UI muestra "no pudimos detectar")', async () => {
    const d = fakeDetector({});
    const r = await detectFurniture(d, 'des', 'https://x/vacia.jpg');
    expect(d.calls).toHaveLength(2);
    expect(r).toEqual({ vocabulary: 'office', objects: [] });
  });
});

describe('finder.startDetection', () => {
  it('stub: foto de oficina → puntos guardados; al recargar no se reprocesa', async () => {
    const photoId = await readyPhoto('oficina-open-plan.jpg');
    const first = await maria().finder.startDetection({ photoId });
    expect(first.status).toBe('succeeded');
    expect(first.vocabulary).toBe('office');
    expect(first.objects.length).toBeGreaterThanOrEqual(5);
    for (const o of first.objects) {
      expect(OFFICE_DETECTION_VOCABULARY).toContain(o.label);
      expect(o.category).not.toBeNull();
      expect(o.box.x + o.box.width).toBeLessThanOrEqual(1.0001);
    }
    // Costo registrado sin tenant (trabajo propio del diseñador).
    expect(h.aiCosts).toHaveLength(1);
    expect(h.aiCosts[0]).toMatchObject({
      operation: 'detect_objects',
      provider: 'stub',
      scope: { tenantId: null },
    });

    const again = await maria().finder.startDetection({ photoId });
    expect(again.objects).toEqual(first.objects);
    expect(h.aiCosts).toHaveLength(1); // no volvió a llamar a la IA
    const reload = await maria().finder.getPhoto({ photoId });
    expect(reload.detection.objects).toEqual(first.objects);
  });

  it('stub: foto "vacia" → éxito con 0 objetos', async () => {
    const photoId = await readyPhoto('sala-vacia.jpg');
    const r = await maria().finder.startDetection({ photoId });
    expect(r).toMatchObject({ status: 'succeeded', objects: [] });
  });

  it('stub: foto "residencial" → fallback al vocabulario genérico', async () => {
    const photoId = await readyPhoto('casa-residencial.jpg');
    const r = await maria().finder.startDetection({ photoId });
    expect(r.vocabulary).toBe('generic');
    for (const o of r.objects) expect(GENERIC_DETECTION_VOCABULARY).toContain(o.label);
  });

  it('error de la IA → failed con código, y se puede reintentar', async () => {
    const photoId = await readyPhoto();
    h.services.finderDetector = fakeDetector({
      fail: new AIError('AI_QUEUE_UNAVAILABLE', 'sin redis', { retryable: false }),
    });
    const failed = await maria().finder.startDetection({ photoId });
    expect(failed).toMatchObject({ status: 'failed', error: 'unavailable' });

    h.services.finderDetector = fakeDetector({ office: [obj('task chair', 0.9)] });
    const ok = await maria().finder.startDetection({ photoId });
    expect(ok).toMatchObject({ status: 'succeeded', error: null });
    expect(ok.objects).toHaveLength(1);
  });

  it('tiempo de espera → failed/timeout; error del proveedor → failed/provider', async () => {
    const photoId = await readyPhoto();
    h.services.finderDetector = fakeDetector({ delayMs: 200, timeoutMs: 20 });
    expect(await maria().finder.startDetection({ photoId })).toMatchObject({
      status: 'failed',
      error: 'timeout',
    });
    h.services.finderDetector = fakeDetector({ fail: new Error('500 del proveedor') });
    expect(await maria().finder.startDetection({ photoId })).toMatchObject({
      status: 'failed',
      error: 'provider',
    });
  });

  it('dos clics a la vez: una sola llamada a la IA', async () => {
    const photoId = await readyPhoto();
    const d = fakeDetector({ office: [obj('task chair', 0.9)], delayMs: 50 });
    h.services.finderDetector = d;
    const [a, b] = await Promise.all([
      maria().finder.startDetection({ photoId }),
      maria().finder.startDetection({ photoId }),
    ]);
    expect(d.calls).toHaveLength(1);
    expect([a.status, b.status].sort()).toEqual(['running', 'succeeded']);
    expect((await maria().finder.getDetection({ photoId })).status).toBe('succeeded');
  });

  it('una detección "running" vieja cuenta como fallida (timeout) y se puede relanzar', async () => {
    const photoId = await readyPhoto();
    await h.services.db
      .update(schema.spacePhotos)
      .set({
        detectionStatus: 'running',
        detectionStartedAt: new Date(h.clock.now.getTime() - 10 * 60 * 1000),
      })
      .where(eq(schema.spacePhotos.id, photoId));
    expect(await maria().finder.getDetection({ photoId })).toMatchObject({
      status: 'failed',
      error: 'timeout',
    });
    const r = await maria().finder.startDetection({ photoId });
    expect(r.status).toBe('succeeded');
  });

  it('force vuelve a detectar y conserva los puntos manuales', async () => {
    const photoId = await readyPhoto();
    await maria().finder.startDetection({ photoId });
    const { object } = await maria().finder.addManualObject({
      photoId,
      box: { x: 0.4, y: 0.4, width: 0.16, height: 0.16 },
      category: 'storage',
    });
    h.services.finderDetector = fakeDetector({ office: [obj('workstation', 0.8)] });
    const r = await maria().finder.startDetection({ photoId, force: true });
    expect(r.objects.map((o) => o.label)).toEqual(['workstation', 'storage']);
    expect(r.objects.at(-1)).toMatchObject({ id: object.id, source: 'manual' });
  });

  it('otro diseñador → NOT_FOUND; foto sin subir → PRECONDITION_FAILED', async () => {
    const photoId = await readyPhoto();
    await h.caller(null).auth.signUp({ email: 'otro@x.example.com', password: 'Clave-larga-123' });
    h.auth.verify('otro@x.example.com');
    await expectTRPCError(as('otro@x.example.com').finder.startDetection({ photoId }), 'NOT_FOUND');
    const pending = await maria().finder.createPhotoUpload({
      contentType: 'image/jpeg',
      sizeBytes: 10,
    });
    await expectTRPCError(
      maria().finder.startDetection({ photoId: pending.photoId }),
      'PRECONDITION_FAILED',
    );
  });
});

describe('finder: puntos manuales', () => {
  it('añadir y quitar; la caja se valida (no puede salirse de la foto)', async () => {
    const photoId = await readyPhoto('sala-vacia.jpg');
    const empty: PhotoDetection = await maria().finder.startDetection({ photoId });
    expect(empty.objects).toEqual([]);

    const { object, detection } = await maria().finder.addManualObject({
      photoId,
      box: { x: 0.42, y: 0.3, width: 0.16, height: 0.16 },
      category: 'task_seating',
    });
    expect(object).toMatchObject({ source: 'manual', confidence: null, category: 'task_seating' });
    expect(detection.objects).toHaveLength(1);
    expect((await maria().finder.getPhoto({ photoId })).detection.objects).toHaveLength(1);

    await expectTRPCError(
      maria().finder.addManualObject({
        photoId,
        box: { x: 0.95, y: 0.3, width: 0.16, height: 0.16 },
        category: 'task_seating',
      }),
      'BAD_REQUEST',
    );
    const after = await maria().finder.removeObject({ photoId, objectId: object.id });
    expect(after.objects).toEqual([]);
    await expectTRPCError(
      maria().finder.removeObject({ photoId, objectId: object.id }),
      'NOT_FOUND',
    );
  });
});

describe('storageNameSlug', () => {
  it('legible, sin acentos ni extensión', () => {
    expect(storageNameSlug('Sala Vacía (2).JPG')).toBe('sala-vacia-2');
    expect(storageNameSlug(undefined)).toBe('');
    expect(storageNameSlug('IMG_0001.HEIC')).toBe('img-0001');
  });
});
