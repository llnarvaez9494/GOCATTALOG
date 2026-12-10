import { verifySpacePhotoToken, type createMemorySpacePhotoStorage } from './space-photos-storage';
import type { Services } from './trpc';

type MemoryStorage = ReturnType<typeof createMemorySpacePhotoStorage>;

const json = (status: number, body: Record<string, unknown>) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

/** Las rutas /api/space-photos/* solo existen con el almacenamiento en memoria (demo y tests). */
function memoryOf(services: Services): MemoryStorage | null {
  const storage = services.spacePhotos;
  return storage.driver === 'memory' && 'store' in storage ? (storage as MemoryStorage) : null;
}

/** Lee el cuerpo sin pasar de `max` bytes (null = lo superó). */
async function readCapped(req: Request, max: number): Promise<Uint8Array | null> {
  if (!req.body) return new Uint8Array();
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

/**
 * PUT a la URL firmada (equivalente en memoria de la subida firmada de Supabase). El token es
 * la credencial: no hace falta sesión, igual que con Supabase. La verificación de tipo real se
 * hace al confirmar (`finder.confirmPhotoUpload`).
 */
export async function handleSpacePhotoPut(services: Services, req: Request): Promise<Response> {
  const storage = memoryOf(services);
  if (!storage) return json(404, { error: 'NOT_FOUND' });
  const check = verifySpacePhotoToken(
    storage.secret,
    new URL(req.url).searchParams.get('token'),
    'put',
    storage.now(),
  );
  if (!check.ok) return json(403, { error: check.error });
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (declared > check.maxBytes) return json(413, { error: 'TOO_LARGE' });
  const bytes = await readCapped(req, check.maxBytes);
  if (!bytes) return json(413, { error: 'TOO_LARGE' });
  if (bytes.length === 0) return json(400, { error: 'EMPTY' });
  storage.store(check.key, bytes, check.contentType);
  return json(200, { key: check.key });
}

/** GET de la URL firmada de lectura (vista previa). */
export function handleSpacePhotoFile(services: Services, req: Request): Response {
  const storage = memoryOf(services);
  if (!storage) return new Response('Not found', { status: 404 });
  const check = verifySpacePhotoToken(
    storage.secret,
    new URL(req.url).searchParams.get('token'),
    'get',
    storage.now(),
  );
  if (!check.ok) return new Response('Forbidden', { status: 403 });
  const object = storage.objects.get(check.key);
  if (!object) return new Response('Not found', { status: 404 });
  return new Response(new Blob([new Uint8Array(object.bytes)], { type: object.contentType }), {
    headers: {
      'content-type': object.contentType,
      'cache-control': 'private, max-age=300',
      'x-content-type-options': 'nosniff',
    },
  });
}
