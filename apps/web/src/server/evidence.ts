import { randomUUID } from 'node:crypto';

import { and, eq, schema, sql } from '@gocattalog/db';

import { EVIDENCE_MAX_BYTES, sniffEvidenceFile } from './assets';
import { resolveAppUser, type AppUser } from './auth/users';
import { LINK_RATE_LIMITS, hitRateLimit } from './rate-limit';
import { readBearerToken, type Services } from './trpc';

const json = (status: number, body: Record<string, unknown>) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

const displayName = (name: string) =>
  Array.from(name)
    .filter((c) => c.charCodeAt(0) >= 0x20 && !'<>"\\/'.includes(c))
    .join('')
    .trim()
    .slice(0, 200) || null;

async function authenticate(services: Services, req: Request): Promise<AppUser | Response> {
  const token = readBearerToken(req.headers);
  const identity = token ? await services.auth.getIdentity(token) : null;
  const user = identity ? await resolveAppUser(services.db, identity, services.now()) : null;
  if (!user) return json(401, { error: 'NOT_AUTHENTICATED' });
  if (!user.emailVerified) return json(403, { error: 'EMAIL_NOT_VERIFIED' });
  return user;
}

/**
 * Subida de un documento de evidencia (licencia, certificado de reventa, membresía). Solo el
 * diseñador, para sí mismo. Tipo por los bytes (PDF, PNG, JPEG, WEBP), máx. 10 MB, bucket
 * PRIVADO. Devuelve el `fileId` que se adjunta a la solicitud.
 */
export async function handleEvidenceUpload(services: Services, req: Request): Promise<Response> {
  const user = await authenticate(services, req);
  if (user instanceof Response) return user;
  if (user.role !== 'designer') return json(403, { error: 'ROLE_NOT_ALLOWED' });
  const designer = await services.db.query.designers.findFirst({
    where: (d, { eq: equals }) => equals(d.userId, user.id),
    columns: { id: true },
  });
  if (!designer) return json(403, { error: 'ACCOUNT_NOT_PROVISIONED' });

  const limited = await hitRateLimit(
    services.db,
    services.hashSecret,
    LINK_RATE_LIMITS.evidenceUploadPerUser,
    user.id,
    services.now(),
  );
  if (!limited.allowed) return json(429, { error: 'RATE_LIMITED' });

  const declared = Number(req.headers.get('content-length') ?? '0');
  if (declared > EVIDENCE_MAX_BYTES + 64 * 1024) return json(413, { error: 'TOO_LARGE' });
  let file: FormDataEntryValue | null;
  try {
    file = (await req.formData()).get('file');
  } catch {
    return json(400, { error: 'INVALID_FORM' });
  }
  if (!(file instanceof Blob)) return json(400, { error: 'FILE_REQUIRED' });
  if (file.size > EVIDENCE_MAX_BYTES) return json(413, { error: 'TOO_LARGE' });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffEvidenceFile(bytes);
  if (!type) return json(415, { error: 'UNSUPPORTED_TYPE' });

  const key = `${designer.id}/evidence-${randomUUID()}.${type.ext}`;
  const url = await services.evidenceFiles.put(key, bytes, type.contentType);
  const fileName = file instanceof File ? displayName(file.name) : null;
  const [row] = await services.db
    .insert(schema.designerEvidenceFiles)
    .values({
      designerId: designer.id,
      storageUrl: url,
      fileName,
      contentType: type.contentType,
      sizeBytes: bytes.length,
    })
    .returning({ id: schema.designerEvidenceFiles.id });
  return json(200, { fileId: row?.id, fileName, contentType: type.contentType });
}

/**
 * Descarga de un documento de evidencia. Lo puede ver: el diseñador dueño; un miembro del
 * tenant al que se lo envió en alguna solicitud; un admin de plataforma. Cualquier otro → 404
 * (no revela que existe).
 */
export async function handleEvidenceGet(
  services: Services,
  req: Request,
  fileId: string,
): Promise<Response> {
  const user = await authenticate(services, req);
  if (user instanceof Response) return user;
  if (!/^[0-9a-f-]{36}$/i.test(fileId)) return json(404, { error: 'NOT_FOUND' });
  const { designerEvidenceFiles, designers, designerLinkRequests } = schema;
  const [file] = await services.db
    .select({
      storageUrl: designerEvidenceFiles.storageUrl,
      contentType: designerEvidenceFiles.contentType,
      fileName: designerEvidenceFiles.fileName,
      ownerUserId: designers.userId,
    })
    .from(designerEvidenceFiles)
    .innerJoin(designers, eq(designers.id, designerEvidenceFiles.designerId))
    .where(eq(designerEvidenceFiles.id, fileId))
    .limit(1);
  if (!file) return json(404, { error: 'NOT_FOUND' });

  let allowed = user.role === 'admin' || file.ownerUserId === user.id;
  if (!allowed && user.tenantId) {
    const [hit] = await services.db
      .select({ id: designerLinkRequests.id })
      .from(designerLinkRequests)
      .where(
        and(
          eq(designerLinkRequests.tenantId, user.tenantId),
          sql`${designerLinkRequests.evidenceJson} @> ${JSON.stringify([{ fileId }])}::jsonb`,
        ),
      )
      .limit(1);
    allowed = hit !== undefined;
  }
  if (!allowed) return json(404, { error: 'NOT_FOUND' });

  const bytes = await services.evidenceFiles.read(file.storageUrl);
  if (!bytes) return json(404, { error: 'NOT_FOUND' });
  const name = (file.fileName ?? 'evidence').replace(/[^\w.\- ]/g, '_');
  return new Response(new Uint8Array(bytes), {
    headers: {
      'content-type': file.contentType,
      'content-disposition': `inline; filename="${name}"`,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
