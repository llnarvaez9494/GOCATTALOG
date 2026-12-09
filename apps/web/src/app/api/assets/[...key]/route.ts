import { isAssetKey } from '@/server/assets';
import { loadServices } from '@/server/services';
import { handleAssetGet } from '@/server/uploads';

export const runtime = 'nodejs';

/** Archivos del almacenamiento en memoria (modo demo). Producción usa URLs de Supabase. */
export async function GET(_req: Request, { params }: { params: Promise<{ key: string[] }> }) {
  const key = (await params).key.join('/');
  if (!isAssetKey(key)) return new Response('Not found', { status: 404 });
  return handleAssetGet(await loadServices(), key);
}
