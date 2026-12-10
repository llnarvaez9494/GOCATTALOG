import { loadServices } from '@/server/services';
import { handleSpacePhotoPut } from '@/server/space-photos';

export const runtime = 'nodejs';

/** Subida firmada de una foto del Finder (solo demo/memoria; en producción va a Supabase). */
export async function PUT(req: Request) {
  return handleSpacePhotoPut(await loadServices(), req);
}
