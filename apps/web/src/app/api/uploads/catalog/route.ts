import { loadServices } from '@/server/services';
import { handleCatalogUpload } from '@/server/uploads';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  return handleCatalogUpload(await loadServices(), req);
}
