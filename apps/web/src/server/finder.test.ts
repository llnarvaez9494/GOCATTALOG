import { eq, schema } from '@gocattalog/db';
import { SPACE_PHOTO_MAX_BYTES } from '@gocattalog/domain';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { handleSpacePhotoFile, handleSpacePhotoPut } from './space-photos';
import {
  createSupabaseSpacePhotoStorage,
  readImageSize,
  signSpacePhotoToken,
  verifySpacePhotoToken,
} from './space-photos-storage';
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

/** PNG mínimo válido de 640×480 (firma + IHDR). */
function png(width = 640, height = 480): Uint8Array {
  const b = new Uint8Array(64);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, width);
  new DataView(b.buffer).setUint32(20, height);
  return b;
}

/** JPEG mínimo con un marcador SOF0 de 4000×3000. */
function jpeg(): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x0b, 0xb8, 0x0f,
    0xa0, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9,
  ]);
}

const origin = 'http://localhost:3013';
const put = (url: string, body: Uint8Array, headers: Record<string, string> = {}) =>
  handleSpacePhotoPut(
    h.services,
    new Request(new URL(url, origin), {
      method: 'PUT',
      body: new Uint8Array(body),
      headers: { 'content-type': 'image/jpeg', ...headers },
    }),
  );

async function newDesigner(email: string) {
  await h.caller(null).auth.signUp({ email, password: 'Clave-larga-123' });
  h.auth.verify(email);
  return as(email);
}

describe('finder: acceso', () => {
  it('sin sesión → UNAUTHORIZED; fabricante → FORBIDDEN', async () => {
    await expectTRPCError(h.caller(null).finder.createProject({}), 'UNAUTHORIZED');
    await expectTRPCError(as(SEED_EMAILS.manufacturer).finder.createProject({}), 'FORBIDDEN');
  });

  it('el proyecto de otro diseñador no existe para mí (NOT_FOUND)', async () => {
    const { id } = await maria().finder.createProject({ name: 'Oficina Lumen' });
    const other = await newDesigner('otro@studio.example.com');
    await expectTRPCError(other.finder.getProject({ projectId: id }), 'NOT_FOUND');
    await expectTRPCError(other.finder.renameProject({ projectId: id, name: 'Mío' }), 'NOT_FOUND');
    await expectTRPCError(
      other.finder.createPhotoUpload({ projectId: id, contentType: 'image/jpeg', sizeBytes: 10 }),
      'NOT_FOUND',
    );
  });
});

describe('finder: proyectos', () => {
  it('crear sin nombre, nombrar después y leer', async () => {
    const created = await maria().finder.createProject({});
    expect(created.name).toBeNull();
    const renamed = await maria().finder.renameProject({
      projectId: created.id,
      name: '  Sala de juntas piso 3  ',
    });
    expect(renamed.name).toBe('Sala de juntas piso 3');
    const got = await maria().finder.getProject({ projectId: created.id });
    expect(got.project.name).toBe('Sala de juntas piso 3');
    expect(got.photos).toEqual([]);
  });
});

describe('finder: subida con URL firmada', () => {
  it('flujo completo: intención (crea el proyecto con nombre) → PUT → confirmar → vista previa', async () => {
    const intent = await maria().finder.createPhotoUpload({
      projectName: 'Open plan Monterrey',
      contentType: 'image/jpeg',
      sizeBytes: jpeg().length,
      originalName: 'IMG_0001.HEIC',
    });
    expect(intent.upload.method).toBe('PUT');
    expect(intent.upload.url).toMatch(/^\/api\/space-photos\/upload\?token=/);

    const res = await put(intent.upload.url, jpeg());
    expect(res.status).toBe(200);

    const { photo } = await maria().finder.confirmPhotoUpload({ photoId: intent.photoId });
    expect(photo).toMatchObject({
      id: intent.photoId,
      projectId: intent.projectId,
      contentType: 'image/jpeg',
      width: 4000,
      height: 3000,
      sizeBytes: jpeg().length,
    });

    const file = handleSpacePhotoFile(h.services, new Request(new URL(photo.viewUrl, origin)));
    expect(file.status).toBe(200);
    expect(file.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(jpeg());

    const project = await maria().finder.getProject({ projectId: intent.projectId });
    expect(project.project.name).toBe('Open plan Monterrey');
    expect(project.photos.map((p) => p.id)).toEqual([intent.photoId]);

    // Confirmar dos veces no cambia nada (idempotente).
    const again = await maria().finder.confirmPhotoUpload({ photoId: intent.photoId });
    expect(again.photo.id).toBe(intent.photoId);
    const restored = await maria().finder.getPhoto({ photoId: intent.photoId });
    expect(restored.project.id).toBe(intent.projectId);
  });

  it('el servidor rechaza más de 10 MB al pedir la URL (BAD_REQUEST)', async () => {
    await expectTRPCError(
      maria().finder.createPhotoUpload({
        contentType: 'image/jpeg',
        sizeBytes: SPACE_PHOTO_MAX_BYTES + 1,
      }),
      'BAD_REQUEST',
    );
    await expectTRPCError(
      maria().finder.createPhotoUpload({
        // @ts-expect-error HEIC se convierte en el cliente; el servidor no lo acepta.
        contentType: 'image/heic',
        sizeBytes: 100,
      }),
      'BAD_REQUEST',
    );
  });

  it('lo que no es imagen se rechaza al confirmar y se borra del almacenamiento', async () => {
    const intent = await maria().finder.createPhotoUpload({
      contentType: 'image/jpeg',
      sizeBytes: 9,
    });
    await put(intent.upload.url, new TextEncoder().encode('%PDF-1.7\n'));
    await expectTRPCError(
      maria().finder.confirmPhotoUpload({ photoId: intent.photoId }),
      'BAD_REQUEST',
      'UNSUPPORTED_TYPE',
    );
    const [row] = await h.t.db
      .select()
      .from(schema.spacePhotos)
      .where(eq(schema.spacePhotos.id, intent.photoId));
    expect(row?.status).toBe('rejected');
    expect(await h.services.spacePhotos.read(row?.storageKey ?? '')).toBeNull();
    await expectTRPCError(
      maria().finder.confirmPhotoUpload({ photoId: intent.photoId }),
      'BAD_REQUEST',
      'PHOTO_REJECTED',
    );
  });

  it('confirmar antes de subir → UPLOAD_MISSING (se puede reintentar el PUT)', async () => {
    const intent = await maria().finder.createPhotoUpload({
      contentType: 'image/png',
      sizeBytes: 64,
    });
    await expectTRPCError(
      maria().finder.confirmPhotoUpload({ photoId: intent.photoId }),
      'PRECONDITION_FAILED',
      'UPLOAD_MISSING',
    );
    expect((await put(intent.upload.url, png())).status).toBe(200);
    const { photo } = await maria().finder.confirmPhotoUpload({ photoId: intent.photoId });
    expect(photo.contentType).toBe('image/png');
    expect([photo.width, photo.height]).toEqual([640, 480]);
  });

  it('URL firmada: token alterado o vencido → 403; cuerpo de más de 10 MB → 413', async () => {
    const intent = await maria().finder.createPhotoUpload({
      contentType: 'image/jpeg',
      sizeBytes: 100,
    });
    expect((await put(`${intent.upload.url}x`, jpeg())).status).toBe(403);
    const big = new Uint8Array(SPACE_PHOTO_MAX_BYTES + 1);
    expect((await put(intent.upload.url, big)).status).toBe(413);
    h.clock.now = new Date(h.clock.now.getTime() + 16 * 60 * 1000);
    const expired = await put(intent.upload.url, jpeg());
    expect(expired.status).toBe(403);
    expect(await expired.json()).toEqual({ error: 'EXPIRED' });
  });

  it('límite de subidas por diseñador (TOO_MANY_REQUESTS)', async () => {
    const { id } = await maria().finder.createProject({});
    for (let i = 0; i < 60; i++) {
      await maria().finder.createPhotoUpload({
        projectId: id,
        contentType: 'image/jpeg',
        sizeBytes: 10,
      });
    }
    await expectTRPCError(
      maria().finder.createPhotoUpload({ projectId: id, contentType: 'image/jpeg', sizeBytes: 10 }),
      'TOO_MANY_REQUESTS',
    );
  });
});

describe('space-photos-storage', () => {
  it('tokens: firma, operación y vencimiento', () => {
    const now = new Date('2026-12-10T00:00:00Z');
    const token = signSpacePhotoToken('s', {
      k: 'a/b.jpg',
      ct: 'image/jpeg',
      max: 5,
      exp: now.getTime() + 1000,
      op: 'put',
    });
    expect(verifySpacePhotoToken('s', token, 'put', now)).toMatchObject({
      ok: true,
      key: 'a/b.jpg',
    });
    expect(verifySpacePhotoToken('s', token, 'get', now)).toEqual({
      ok: false,
      error: 'INVALID_TOKEN',
    });
    expect(verifySpacePhotoToken('otro', token, 'put', now).ok).toBe(false);
    expect(verifySpacePhotoToken('s', null, 'put', now).ok).toBe(false);
    expect(verifySpacePhotoToken('s', token, 'put', new Date(now.getTime() + 2000))).toEqual({
      ok: false,
      error: 'EXPIRED',
    });
  });

  it('driver de Supabase: URL firmada de subida y de lectura, lectura y borrado', async () => {
    const calls: { url: string; method: string; body?: string }[] = [];
    const fake = ((input: string | URL | Request, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString();
      calls.push({ url, method: init?.method ?? 'GET', body: init?.body as string | undefined });
      if (url.includes('/upload/sign/')) {
        return Promise.resolve(
          Response.json({ url: '/object/upload/sign/space-photos/d/p.jpg?token=abc' }),
        );
      }
      if (url.includes('/object/sign/')) {
        return Promise.resolve(
          Response.json({ signedURL: '/object/sign/space-photos/d/p.jpg?token=xyz' }),
        );
      }
      if (init?.method === 'DELETE') return Promise.resolve(Response.json([]));
      if (init?.method === 'HEAD') {
        return Promise.resolve(
          new Response(null, { status: url.endsWith('/gone.jpg') ? 404 : 200 }),
        );
      }
      return Promise.resolve(new Response(new Uint8Array([1, 2, 3])));
    }) as typeof fetch;
    const storage = createSupabaseSpacePhotoStorage({
      url: 'https://proj.supabase.co/',
      serviceRoleKey: 'srk',
      fetch: fake,
      now: () => new Date('2026-12-10T00:00:00Z'),
    });
    const upload = await storage.createUploadUrl('d/p.jpg', 'image/jpeg');
    expect(upload.url).toBe(
      'https://proj.supabase.co/storage/v1/object/upload/sign/space-photos/d/p.jpg?token=abc',
    );
    expect(upload.headers).toEqual({ 'content-type': 'image/jpeg' });
    expect(await storage.createReadUrl('d/p.jpg', 600)).toBe(
      'https://proj.supabase.co/storage/v1/object/sign/space-photos/d/p.jpg?token=xyz',
    );
    expect(await storage.read('d/p.jpg')).toEqual(new Uint8Array([1, 2, 3]));
    // exists(): HEAD, sin descargar el objeto.
    expect(await storage.exists('d/p.jpg')).toBe(true);
    expect(calls.at(-1)).toMatchObject({
      url: 'https://proj.supabase.co/storage/v1/object/space-photos/d/p.jpg',
      method: 'HEAD',
    });
    expect(await storage.exists('d/gone.jpg')).toBe(false);
    await storage.remove('d/p.jpg');
    expect(calls.at(-1)).toMatchObject({
      url: 'https://proj.supabase.co/storage/v1/object/space-photos',
      method: 'DELETE',
      body: JSON.stringify({ prefixes: ['d/p.jpg'] }),
    });
    await expect(storage.createUploadUrl('../x.jpg', 'image/jpeg')).rejects.toThrow();
  });

  it('readImageSize: PNG, JPEG y desconocido', () => {
    expect(readImageSize(png(1920, 1080))).toEqual({ width: 1920, height: 1080 });
    expect(readImageSize(jpeg())).toEqual({ width: 4000, height: 3000 });
    expect(readImageSize(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});
