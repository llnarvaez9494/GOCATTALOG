import { handleCatalogImportUpload } from '@/server/catalog-import/upload';
import { loadServices } from '@/server/services';

export const runtime = 'nodejs';
// Un PDF de 50 MB puede tardar en llegar; el procesamiento NO ocurre aquí (va a la cola).
export const maxDuration = 60;

export async function POST(req: Request) {
  return handleCatalogImportUpload(await loadServices(), req);
}
