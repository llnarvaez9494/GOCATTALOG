import { sql, type SQL } from 'drizzle-orm';
import { char, timestamp, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';

/** PK uuid generado por Postgres (gen_random_uuid, nativo desde PG13). */
export const id = () => uuid('id').primaryKey().defaultRandom();

/** tenant_id obligatorio de toda tabla de tenant. */
export const tenantId = () => uuid('tenant_id').notNull();

export const createdAt = () =>
  timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow();

export const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/** Código ISO 4217 (USD, MXN, EUR…). El formato se valida con `isCurrency`. */
export const currency = () => char('currency', { length: 3 }).notNull().default('USD');

export const isCurrency = (column: AnyPgColumn): SQL => sql`${column} ~ '^[A-Z]{3}$'`;
