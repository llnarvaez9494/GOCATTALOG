import { handleEvidenceGet } from '@/server/evidence';
import { loadServices } from '@/server/services';

export const runtime = 'nodejs';

export async function GET(req: Request, { params }: { params: Promise<{ fileId: string }> }) {
  const { fileId } = await params;
  return handleEvidenceGet(await loadServices(), req, fileId);
}
