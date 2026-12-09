import { and, eq, isNull, schema, sql, type AppDatabase } from '@gocattalog/db';
import type { UserRole } from '@gocattalog/domain';

import type { AuthIdentity } from './provider';

const { users } = schema;

export interface AppUser {
  id: string;
  email: string;
  emailDomain: string;
  role: UserRole;
  tenantId: string | null;
  emailVerified: boolean;
}

/**
 * Traduce la identidad del proveedor a nuestro usuario (rol y tenant).
 * 1. Busca por auth_provider_id.
 * 2. Si no existe y el correo está VERIFICADO, reclama una cuenta creada antes por un admin
 *    (mismo email, auth_provider_id NULL) — así un fabricante invitado puede activar su cuenta.
 * 3. Sincroniza verified_at la primera vez que llega verificado.
 * Devuelve null si la identidad no corresponde a ninguna cuenta de la plataforma.
 */
export async function resolveAppUser(
  db: AppDatabase,
  identity: AuthIdentity,
  now: Date,
): Promise<AppUser | null> {
  let row = await db.query.users.findFirst({
    where: eq(users.authProviderId, identity.authUserId),
  });

  if (!row && identity.emailVerified) {
    const [claimed] = await db
      .update(users)
      .set({ authProviderId: identity.authUserId })
      .where(and(sql`lower(${users.email}) = ${identity.email}`, isNull(users.authProviderId)))
      .returning();
    // Carrera: otro request de la misma identidad pudo reclamar la cuenta entre la búsqueda y
    // el UPDATE (que entonces no toca filas). Releer por auth_provider_id antes de rendirse.
    row =
      claimed ??
      (await db.query.users.findFirst({
        where: eq(users.authProviderId, identity.authUserId),
      }));
  }
  if (!row) return null;

  if (identity.emailVerified && row.verifiedAt === null) {
    await db.update(users).set({ verifiedAt: now }).where(eq(users.id, row.id));
  }

  return {
    id: row.id,
    email: row.email,
    emailDomain: row.emailDomain,
    role: row.role,
    tenantId: row.tenantId,
    emailVerified: identity.emailVerified,
  };
}
