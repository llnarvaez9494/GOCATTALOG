import { handleEvidenceUpload } from '@/server/evidence';
import { loadServices } from '@/server/services';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  return handleEvidenceUpload(await loadServices(), req);
}
