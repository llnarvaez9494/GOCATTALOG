// @vitest-environment node
import {
  SPACE_PHOTO_MAX_BYTES,
  SPACE_PHOTO_TARGET_BYTES,
  type CreatePhotoUploadInput,
  type PhotoUploadIntent,
  type SpacePhoto,
} from '@gocattalog/domain';
import { describe, expect, it } from 'vitest';

import {
  classifySpacePhoto,
  compressSpacePhoto,
  createUploadController,
  fitWithin,
  UploadError,
  uploadPercent,
  type ImageCodec,
  type Transport,
  type UploadState,
} from './index';

const MB = 1024 * 1024;

/** Archivo como el de la web (File) sin depender del DOM. */
const file = (name: string, type: string, size: number) =>
  new File([new Uint8Array(size)], name, { type });

/**
 * Códec falso con el comportamiento de uno real: una foto de 6000×4000 que, re-codificada,
 * pesa proporcional a los píxeles y a la calidad.
 */
function fakeCodec(opts: { decodable?: boolean; bytesPerPixel?: number } = {}) {
  const calls: { width: number; height: number; quality: number }[] = [];
  const codec: ImageCodec<File> = {
    decode: () => Promise.resolve(opts.decodable === false ? null : { width: 6000, height: 4000 }),
    encode: (_f, width, height, quality) => {
      calls.push({ width, height, quality });
      const size = Math.round(width * height * quality * (opts.bytesPerPixel ?? 1.2));
      // Solo importa el tamaño: no reservamos los bytes de verdad.
      return Promise.resolve({ size, type: 'image/jpeg' } as Blob);
    },
    original: (f) => Promise.resolve(f),
  };
  return { codec, calls };
}

describe('validación', () => {
  it('acepta JPG/PNG/WEBP/HEIC (HEIC también sin MIME, por extensión) y hasta 50 MB', () => {
    expect(classifySpacePhoto(file('a.jpg', 'image/jpeg', 20 * MB))).toEqual({
      ok: true,
      kind: 'jpeg',
    });
    expect(classifySpacePhoto(file('IMG_1.HEIC', '', 3 * MB))).toEqual({ ok: true, kind: 'heic' });
    expect(classifySpacePhoto(file('b.heif', 'image/heif', 3 * MB))).toMatchObject({ ok: true });
    expect(classifySpacePhoto(file('c.webp', 'image/webp', 1))).toMatchObject({ ok: true });
  });

  it('rechaza lo que no es imagen, lo vacío y lo enorme', () => {
    expect(classifySpacePhoto(file('notas.txt', 'text/plain', 10))).toEqual({
      ok: false,
      error: 'unsupported',
    });
    expect(classifySpacePhoto(file('plano.pdf', 'application/pdf', 10))).toMatchObject({
      error: 'unsupported',
    });
    // Un PDF renombrado a .jpg con su MIME real tampoco pasa.
    expect(classifySpacePhoto(file('truco.jpg', 'application/pdf', 10))).toMatchObject({
      error: 'unsupported',
    });
    expect(classifySpacePhoto(file('a.jpg', 'image/jpeg', 0))).toMatchObject({ error: 'empty' });
    expect(classifySpacePhoto(file('a.jpg', 'image/jpeg', 60 * MB))).toMatchObject({
      error: 'tooLarge',
    });
  });
});

describe('compresión', () => {
  it('fitWithin nunca agranda y respeta el lado mayor', () => {
    expect(fitWithin(6000, 4000, 2560)).toEqual({ width: 2560, height: 1707 });
    expect(fitWithin(800, 600, 2560)).toEqual({ width: 800, height: 600 });
  });

  it('una foto de 20 MB queda ≤ 4 MB con el primer intento posible', async () => {
    const { codec, calls } = fakeCodec();
    const result = await compressSpacePhoto(
      file('oficina.jpg', 'image/jpeg', 20 * MB),
      'jpeg',
      codec,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.blob.size).toBeLessThanOrEqual(SPACE_PHOTO_TARGET_BYTES);
    expect(result.contentType).toBe('image/jpeg');
    expect(calls[0]).toEqual({ width: 2560, height: 1707, quality: 0.85 });
    expect(Math.max(result.width ?? 0, result.height ?? 0)).toBeLessThanOrEqual(2560);
  });

  it('baja calidad y tamaño hasta entrar; si nunca llega al objetivo acepta ≤ 10 MB', async () => {
    const { codec, calls } = fakeCodec({ bytesPerPixel: 3 });
    const result = await compressSpacePhoto(file('x.jpg', 'image/jpeg', 30 * MB), 'jpeg', codec);
    expect(result.ok).toBe(true);
    expect(calls.length).toBeGreaterThan(1);
    if (result.ok) expect(result.blob.size).toBeLessThanOrEqual(SPACE_PHOTO_TARGET_BYTES);
    const huge = fakeCodec({ bytesPerPixel: 1000 });
    expect(
      await compressSpacePhoto(file('x.jpg', 'image/jpeg', 30 * MB), 'jpeg', huge.codec),
    ).toEqual({
      ok: false,
      error: 'compressFailed',
    });
  });

  it('sin decodificar: HEIC → heicUnsupported; JPG ≤ 10 MB se sube tal cual; > 10 MB falla', async () => {
    const { codec } = fakeCodec({ decodable: false });
    expect(await compressSpacePhoto(file('a.heic', '', 3 * MB), 'heic', codec)).toEqual({
      ok: false,
      error: 'heicUnsupported',
    });
    const small = await compressSpacePhoto(file('a.jpg', 'image/jpeg', 2 * MB), 'jpeg', codec);
    expect(small).toMatchObject({ ok: true, contentType: 'image/jpeg', width: null });
    expect(await compressSpacePhoto(file('a.jpg', 'image/jpeg', 20 * MB), 'jpeg', codec)).toEqual({
      ok: false,
      error: 'compressFailed',
    });
  });
});

/* ───────── Máquina de estados ───────── */

const PHOTO: SpacePhoto = {
  id: '00000000-0000-4000-8000-0000000000f1',
  projectId: '00000000-0000-4000-8000-0000000000a1',
  contentType: 'image/jpeg',
  sizeBytes: 1000,
  width: 2560,
  height: 1707,
  viewUrl: '/api/space-photos/file?token=t',
};

function intent(n: number, expiresAt = '2999-01-01T00:00:00Z'): PhotoUploadIntent {
  return {
    projectId: PHOTO.projectId,
    photoId: PHOTO.id,
    upload: { url: `/upload?n=${String(n)}`, method: 'PUT', headers: {}, expiresAt },
    maxBytes: SPACE_PHOTO_MAX_BYTES,
  };
}

function setup(
  script: (n: number) => 'ok' | 'network' | number,
  confirm?: () => Promise<SpacePhoto>,
) {
  const states: UploadState[] = [];
  const creates: CreatePhotoUploadInput[] = [];
  const puts: { url: string; size: number }[] = [];
  const sleeps: number[] = [];
  let putCount = 0;
  const transport: Transport = (req, onProgress) => {
    const step = script(putCount++);
    puts.push({ url: req.url, size: req.body.size });
    if (step === 'network') return Promise.reject(new Error('offline'));
    onProgress(req.body.size / 2, req.body.size);
    onProgress(req.body.size, req.body.size);
    return Promise.resolve({ status: step === 'ok' ? 200 : step });
  };
  const project = {
    projectName: 'Piso 3' as string | undefined,
    projectId: undefined as string | undefined,
  };
  const controller = createUploadController<File>(
    () => ({
      api: {
        createUpload: (input) => {
          creates.push(input);
          return Promise.resolve(intent(creates.length));
        },
        confirm: confirm ?? (() => Promise.resolve(PHOTO)),
      },
      codec: fakeCodec().codec,
      transport,
      project: () => project,
      sleep: (ms) => {
        sleeps.push(ms);
        return Promise.resolve();
      },
    }),
    (s) => states.push(s),
  );
  return { controller, states, creates, puts, sleeps, project };
}

describe('subida: estados, progreso y reintentos', () => {
  it('20 MB: comprime, pide la URL (con el nombre del proyecto), sube con progreso y confirma', async () => {
    const t = setup(() => 'ok');
    await t.controller.select(file('oficina.jpg', 'image/jpeg', 20 * MB));
    expect(t.states.map((s) => s.status)).toEqual([
      'compressing',
      'requesting',
      'uploading',
      'uploading',
      'uploading',
      'confirming',
      'success',
    ]);
    expect(t.creates[0]).toMatchObject({ projectName: 'Piso 3', contentType: 'image/jpeg' });
    expect(t.creates[0]?.sizeBytes).toBeLessThanOrEqual(SPACE_PHOTO_TARGET_BYTES);
    expect(t.puts[0]?.size).toBeLessThanOrEqual(SPACE_PHOTO_MAX_BYTES);
    expect(uploadPercent(t.states[3] as UploadState)).toBe(50);
    expect(t.controller.getState()).toEqual({ status: 'success', photo: PHOTO });
  });

  it('un archivo que no es imagen queda en error claro, sin subir nada y sin reintento', async () => {
    const t = setup(() => 'ok');
    await t.controller.select(file('notas.txt', 'text/plain', 100));
    expect(t.controller.getState()).toEqual({
      status: 'error',
      code: 'unsupported',
      stage: 'select',
      retryable: false,
    });
    expect(t.creates).toHaveLength(0);
    expect(t.puts).toHaveLength(0);
  });

  it('red caída: 2 reintentos automáticos, luego error reintentable; "Reintentar" reutiliza URL y foto', async () => {
    let online = false;
    const t = setup(() => (online ? 'ok' : 'network'));
    await t.controller.select(file('oficina.jpg', 'image/jpeg', 20 * MB));
    expect(t.puts).toHaveLength(3);
    expect(t.sleeps).toEqual([500, 1500]);
    expect(t.controller.getState()).toEqual({
      status: 'error',
      code: 'network',
      stage: 'upload',
      retryable: true,
    });
    online = true;
    await t.controller.retry();
    expect(t.controller.getState().status).toBe('success');
    expect(t.creates).toHaveLength(1); // misma URL firmada, mismo proyecto
    expect(t.puts.map((p) => p.url)).toEqual([
      '/upload?n=1',
      '/upload?n=1',
      '/upload?n=1',
      '/upload?n=1',
    ]);
  });

  it('URL rechazada (403) → pide otra al mismo proyecto; 5xx persistente → error de servidor', async () => {
    const t = setup((n) => (n === 0 ? 403 : 'ok'));
    await t.controller.select(file('a.jpg', 'image/jpeg', 2 * MB));
    expect(t.controller.getState().status).toBe('success');
    expect(t.creates).toHaveLength(2);
    expect(t.creates[1]).toMatchObject({ projectId: PHOTO.projectId });
    expect(t.creates[1]).not.toHaveProperty('projectName');

    const s = setup(() => 503);
    await s.controller.select(file('a.jpg', 'image/jpeg', 2 * MB));
    expect(s.controller.getState()).toMatchObject({
      status: 'error',
      code: 'server',
      retryable: true,
    });
  });

  it('confirmar antes de que el archivo exista → re-sube una vez y confirma', async () => {
    let confirms = 0;
    const t = setup(
      () => 'ok',
      () =>
        confirms++ === 0
          ? Promise.reject(new UploadError('uploadMissing'))
          : Promise.resolve(PHOTO),
    );
    await t.controller.select(file('a.jpg', 'image/jpeg', 2 * MB));
    expect(t.controller.getState().status).toBe('success');
    expect(t.puts).toHaveLength(2);
  });

  it('el servidor rechaza la foto → error no reintentable; reset vuelve a vacío', async () => {
    const t = setup(
      () => 'ok',
      () => Promise.reject(new UploadError('rejected')),
    );
    await t.controller.select(file('a.jpg', 'image/jpeg', 2 * MB));
    expect(t.controller.getState()).toMatchObject({ code: 'rejected', retryable: false });
    await t.controller.retry(); // no hace nada
    expect(t.puts).toHaveLength(1);
    t.controller.reset();
    expect(t.controller.getState()).toEqual({ status: 'idle' });
  });
});
