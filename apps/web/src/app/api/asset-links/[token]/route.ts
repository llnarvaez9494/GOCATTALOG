import { handleAssetLink } from '@/server/asset-links';
import { loadServices } from '@/server/services';

export const runtime = 'nodejs';

/** Link firmado (7 días) a un asset del fabricante, desde el correo de cotización (Prompt 22). */
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return handleAssetLink(await loadServices(), token, req.url);
}
