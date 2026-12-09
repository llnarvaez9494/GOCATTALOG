import { randomUUID } from 'node:crypto';

import { ASSET_TYPES, type AssetTypeCode, type UploadKind } from '@gocattalog/domain';

import {
  CATALOG_FILE_KINDS,
  CATALOG_UPLOAD_MAX_BYTES,
  EXTENSION_OF,
  LOGO_MAX_BYTES,
  sniffCatalogFile,
  sniffImageType,
} from './assets';
import { resolveAppUser } from './auth/users';
import { hitRateLimit } from './rate-limit';
import { CATALOG_RATE_LIMITS, ONBOARDING_RATE_LIMITS } from './rate-limit';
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

/** Para qué es el archivo: un tipo de asset, la imagen principal/de variante o un certificado. */
const PURPOSE_KINDS: Record<string, readonly UploadKind[]> = {
  ...Object.fromEntries(
    (Object.keys(ASSET_TYPES) as AssetTypeCode[]).map((t) => [`asset:${t}`, ASSET_TYPES[t].upload]),
  ),
  main_image: ['image'],
  variant_image: ['image'],
  certification: ['pdf'],
};

/** Nombre original, solo para mostrarlo (nunca forma parte de la clave). */
const displayName = (name: string) =>
  Array.from(name)
    .filter((c) => c.charCodeAt(0) >= 0x20 && !'<>"\\/'.includes(c))
    .join('')
    .trim()
    .slice(0, 200) || null;

/**
 * Subida de un archivo del catálogo (CAD, Revit, PDF, imagen…). Solo un fabricante
 * verificado, para SU tenant. El tipo se decide por los bytes y debe ser uno de los que
 * admite el `purpose`. Devuelve la URL para guardarla con `catalogAdmin.create/update`.
 */
export async function handleCatalogUpload(services: Services, req: Request): Promise<Response> {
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
    CATALOG_RATE_LIMITS.assetUploadPerUser,
    user.id,
    services.now(),
  );
  if (!limited.allowed) return json(429, { error: 'RATE_LIMITED' });

  const declared = Number(req.headers.get('content-length') ?? '0');
  if (declared > CATALOG_UPLOAD_MAX_BYTES + 64 * 1024) return json(413, { error: 'TOO_LARGE' });

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return json(400, { error: 'INVALID_FORM' });
  }
  const purpose = form.get('purpose');
  const allowed = typeof purpose === 'string' ? PURPOSE_KINDS[purpose] : undefined;
  if (!allowed || allowed.length === 0) return json(400, { error: 'INVALID_PURPOSE' });
  const file = form.get('file');
  if (!(file instanceof Blob)) return json(400, { error: 'FILE_REQUIRED' });
  if (file.size > CATALOG_UPLOAD_MAX_BYTES) return json(413, { error: 'TOO_LARGE' });

  const bytes = new Uint8Array(await file.arrayBuffer());
  const sniffed = sniffCatalogFile(bytes);
  if (!sniffed || !allowed.includes(sniffed.kind)) {
    return json(415, { error: 'UNSUPPORTED_TYPE', allowed });
  }
  if (bytes.length > CATALOG_FILE_KINDS[sniffed.kind].max) return json(413, { error: 'TOO_LARGE' });

  const prefix = (typeof purpose === 'string' ? purpose : 'file')
    .replace(/^asset:/, '')
    .replace(/[^a-z0-9]+/g, '-');
  const key = `${user.tenantId}/${prefix}-${randomUUID()}.${sniffed.ext}`;
  const url = await services.assets.put(key, bytes, sniffed.contentType);
  const name = file instanceof File ? displayName(file.name) : null;
  return json(200, { url, fileName: name, kind: sniffed.kind });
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
      // Lo que no es imagen se descarga; nunca se interpreta en el origen de la app.
      ...(asset.contentType.startsWith('image/')
        ? {}
        : { 'content-disposition': 'attachment', 'content-security-policy': 'sandbox' }),
    },
  });
}
