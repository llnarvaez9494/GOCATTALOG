import { loadServices } from '@/server/services';
import { handleSpacePhotoFile } from '@/server/space-photos';

export const runtime = 'nodejs';

/** Lectura firmada de una foto del Finder (solo demo/memoria; en producción la sirve Supabase). */
export async function GET(req: Request) {
  return handleSpacePhotoFile(await loadServices(), req);
}
