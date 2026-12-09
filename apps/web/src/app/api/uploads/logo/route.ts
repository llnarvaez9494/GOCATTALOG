import { loadServices } from '@/server/services';
import { handleLogoUpload } from '@/server/uploads';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  return handleLogoUpload(await loadServices(), req);
}
