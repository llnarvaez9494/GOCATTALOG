import { randomUUID } from 'node:crypto';

import { EXTENSION_OF, LOGO_MAX_BYTES, sniffImageType } from './assets';
import { resolveAppUser } from './auth/users';
import { hitRateLimit } from './rate-limit';
import { ONBOARDING_RATE_LIMITS } from './rate-limit';
import { readBearerToken, type Services } from './trpc';

const json = (status: number, body: Record<string, unknown>) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

/**
 * Subida del logo (paso 1 del onboarding). Solo un fabricante verificado, para SU tenant.
 * El tipo se decide por los bytes (PNG/JPEG/WEBP, nunca SVG) y el tamaño máximo es 2 MB.
 * Devuelve la URL para guardarla en branding_json.logoUrl con `onboarding.saveStep`.
 */
export async function handleLogoUpload(services: Services, req: Request): Promise<Response> {
  const token = readBearerToken(req.headers);
  const identity = token ? await services.auth.getIdentity(token) : null;
  const user = identity ? await resolveAppUser(services.db, identity, services.now()) : null;
  if (!user) return json(401, { error: 'NOT_AUTHENTICATED' });
  if (!user.emailVerified) return json(403, { error: 'EMAIL_NOT_VERIFIED' });
  if (user.role !== 'manufacturer' || !user.tenantId)
    return json(403, { error: 'ROLE_NOT_ALLOWED' });

  const limited = await hitRateLimit(
    services.db,
    services.hashSecret,
    ONBOARDING_RATE_LIMITS.logoUploadPerUser,
    user.id,
    services.now(),
  );
  if (!limited.allowed) return json(429, { error: 'RATE_LIMITED' });

  const declared = Number(req.headers.get('content-length') ?? '0');
  if (declared > LOGO_MAX_BYTES + 64 * 1024) return json(413, { error: 'TOO_LARGE' });

  let file: FormDataEntryValue | null;
  try {
    file = (await req.formData()).get('file');
  } catch {
    return json(400, { error: 'INVALID_FORM' });
  }
  if (!(file instanceof Blob)) return json(400, { error: 'FILE_REQUIRED' });
  if (file.size > LOGO_MAX_BYTES) return json(413, { error: 'TOO_LARGE' });

  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffImageType(bytes);
  if (!type) return json(415, { error: 'UNSUPPORTED_TYPE' });

  const key = `${user.tenantId}/logo-${randomUUID()}.${EXTENSION_OF[type]}`;
  const url = await services.assets.put(key, bytes, type);
  return json(200, { url });
}

/** Sirve un archivo del almacenamiento en memoria (demo). En producción responde 404. */
export async function handleAssetGet(services: Services, key: string): Promise<Response> {
  const asset = await services.assets.get(key);
  if (!asset) return new Response('Not found', { status: 404 });
  return new Response(new Blob([new Uint8Array(asset.bytes)], { type: asset.contentType }), {
    headers: {
      'content-type': asset.contentType,
      'cache-control': 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
    },
  });
}
