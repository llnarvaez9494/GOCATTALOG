import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text } from 'drizzle-orm/pg-core';

import { timestamptz } from './_shared';

/**
 * Contadores de rate limiting por ventana fija (endpoints de auth: login, registro,
 * reenvío de verificación). Vive en Postgres para que el límite se comparta entre todas
 * las instancias serverless. La clave ya viene "hasheada" (nunca el email ni la IP en claro).
 */
export const authRateLimits = pgTable(
  'auth_rate_limits',
  {
    key: text('key').primaryKey(),
    windowStart: timestamptz('window_start').notNull(),
    hits: integer('hits').notNull().default(0),
    expiresAt: timestamptz('expires_at').notNull(),
  },
  (t) => [
    index('auth_rate_limits_expires_idx').on(t.expiresAt),
    check('auth_rate_limits_hits_ck', sql`${t.hits} >= 0`),
  ],
).enableRLS();
