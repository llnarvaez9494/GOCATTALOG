import { randomUUID } from 'node:crypto';

import { markImportFailed, sniffImportFile } from '@gocattalog/catalog-import';
import { schema } from '@gocattalog/db';
import { IMPORT_LIMITS, IMPORT_SCOPES, type ImportScope } from '@gocattalog/domain';

import { AUDIT_ACTIONS, recordAudit } from '../audit';
import { resolveAppUser } from '../auth/users';
import { CATALOG_RATE_LIMITS, hitRateLimit } from '../rate-limit';
import { readBearerToken, type Services } from '../trpc';

const json = (status: number, body: Record<string, unknown>) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

const CONTENT_TYPES = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
} as const;

const MAX_UPLOAD = Math.max(...Object.values(IMPORT_LIMITS.maxBytes));

/** Nombre mostrable del archivo (sin rutas ni caracteres de control). */
function displayName(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? 'archivo';
  // eslint-disable-next-line no-control-regex
  return base.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 200) || 'archivo';
}

/**
 * Subida de un catálogo para importar (Prompt 08): xlsx, csv o pdf (máx. 50 MB el PDF).
 * El tipo se decide por los bytes. Guarda el archivo (privado), crea la versión en
 * `processing` y la despacha a la cola. Responde 202 con el id para seguir el progreso.
 */
export async function handleCatalogImportUpload(
  services: Services,
  req: Request,
): Promise<Response> {
  const token = readBearerToken(req.headers);
  const identity = token ? await services.auth.getIdentity(token) : null;
  const user = identity ? await resolveAppUser(services.db, identity, services.now()) : null;
  if (!user) return json(401, { error: 'NOT_AUTHENTICATED' });
  if (!user.emailVerified) return json(403, { error: 'EMAIL_NOT_VERIFIED' });
  if (user.role !== 'manufacturer' || !user.tenantId) {
    return json(403, { error: 'ROLE_NOT_ALLOWED' });
  }
  const tenantId = user.tenantId;

  const declared = Number(req.headers.get('content-length') ?? '0');
  if (declared > MAX_UPLOAD + 64 * 1024) return json(413, { error: 'TOO_LARGE' });

  const limited = await hitRateLimit(
    services.db,
    services.hashSecret,
    CATALOG_RATE_LIMITS.importPerUser,
    user.id,
    services.now(),
  );
  if (!limited.allowed) return json(429, { error: 'RATE_LIMITED' });

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return json(400, { error: 'INVALID_FORM' });
  }
  const file = form.get('file');
  if (!(file instanceof Blob)) return json(400, { error: 'FILE_REQUIRED' });
  if (file.size === 0) return json(400, { error: 'EMPTY_FILE' });
  // Prompt 09: "full" = es el catálogo completo (se detectan descontinuados). Sin el campo se
  // asume "partial": nunca se propone descontinuar por omisión.
  const rawScope = form.get('scope');
  if (rawScope !== null && !(IMPORT_SCOPES as readonly unknown[]).includes(rawScope)) {
    return json(400, { error: 'INVALID_SCOPE', allowed: IMPORT_SCOPES });
  }
  const scope: ImportScope = rawScope === 'full' ? 'full' : 'partial';
  if (file.size > MAX_UPLOAD) return json(413, { error: 'TOO_LARGE' });
  const fileName = displayName(file instanceof File ? file.name : 'archivo');

  const bytes = new Uint8Array(await file.arrayBuffer());
  const sniffed = sniffImportFile(bytes, fileName);
  if ('error' in sniffed) {
    return json(415, { error: sniffed.error, allowed: ['xlsx', 'csv', 'pdf'] });
  }
  const kind = sniffed.kind;
  if (bytes.length > IMPORT_LIMITS.maxBytes[kind]) {
    return json(413, { error: 'TOO_LARGE', maxBytes: IMPORT_LIMITS.maxBytes[kind] });
  }

  const key = `${tenantId}/import-${randomUUID()}.${kind}`;
  const url = await services.importFiles.put(key, bytes, CONTENT_TYPES[kind]);
  const now = services.now();
  const versionId = await services.db.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.catalogVersions)
      .values({
        tenantId,
        sourceFileUrl: url,
        fileName,
        fileKind: kind,
        fileSizeBytes: bytes.length,
        scope,
        createdBy: user.id,
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: schema.catalogVersions.id });
    if (!row) throw new Error('No se pudo crear la versión');
    await recordAudit(tx, {
      action: AUDIT_ACTIONS.CATALOG_IMPORT_UPLOADED,
      actorId: user.id,
      tenantId,
      targetType: 'catalog_version',
      targetId: row.id,
      metadata: { fileKind: kind, fileSizeBytes: bytes.length, scope },
    });
    return row.id;
  });

  try {
    await services.imports.dispatch({ tenantId, versionId });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    await markImportFailed(services.db, { tenantId, versionId }, 'queue_unavailable', detail, now);
    return json(503, { error: 'QUEUE_UNAVAILABLE', versionId });
  }
  return json(202, { versionId, fileKind: kind });
}
