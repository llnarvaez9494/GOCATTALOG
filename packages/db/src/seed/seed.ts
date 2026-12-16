import { getTableColumns, sql, type SQL } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT, PgTable } from 'drizzle-orm/pg-core';

import {
  addonRequests,
  catalogChanges,
  catalogVersions,
  designerLinks,
  designers,
  productAssets,
  productCertifications,
  productCom,
  products,
  productSpecs,
  productVariants,
  quoteItems,
  quotes,
  sessionsUsage,
  tenantServicePricing,
  tenants,
  tenantCategories,
  users,
} from '../schema';
import * as data from './data';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- acepta cualquier driver de Drizzle (postgres-js, PGlite)
export type SeedDatabase = PgDatabase<PgQueryResultHKT, any>;

/**
 * SET col = EXCLUDED.col solo para las columnas que trae el seed: created_at y demás
 * defaults quedan como en la primera corrida, así una segunda corrida no cambia nada.
 */
function excludedSet(
  table: PgTable,
  rows: readonly Record<string, unknown>[],
): Record<string, SQL> {
  const columns = getTableColumns(table);
  const keys = new Set(rows.flatMap((row) => Object.keys(row)));
  const set: Record<string, SQL> = {};
  for (const key of keys) {
    const column = columns[key];
    if (!column || key === 'id') continue;
    set[key] = sql.raw(`excluded."${column.name}"`);
  }
  return set;
}

async function upsert<T extends PgTable>(
  db: SeedDatabase,
  table: T,
  rows: readonly T['$inferInsert'][],
): Promise<void> {
  if (rows.length === 0) return;
  const records = rows as readonly Record<string, unknown>[];
  const idColumn = getTableColumns(table).id;
  if (!idColumn) throw new Error('El seed requiere tablas con columna id');
  await db
    .insert(table)
    .values(rows as T['$inferInsert'][])
    .onConflictDoUpdate({ target: idColumn, set: excludedSet(table, records) });
}

/**
 * Seed reproducible e idempotente (ids fijos + upsert, en una sola transacción).
 * Requiere las migraciones aplicadas (categorías y estándares vienen de la 0002).
 * Se niega a correr con NODE_ENV=production, salvo `inMemoryDemo: true`: el modo demo local
 * de la web (`next start` + GOCATTALOG_DEMO=1) siembra una base PGlite EN MEMORIA, nunca una real.
 */
export async function seed(
  db: SeedDatabase,
  options: { inMemoryDemo?: boolean } = {},
): Promise<void> {
  if (process.env.NODE_ENV === 'production' && options.inMemoryDemo !== true) {
    throw new Error('El seed de demostración no corre con NODE_ENV=production');
  }
  await db.transaction(async (tx) => {
    const t = tx as unknown as SeedDatabase;
    await upsert(t, tenants, data.seedTenants);
    await upsert(t, users, data.seedUsers);
    await upsert(t, designers, data.seedDesigners);
    await upsert(t, designerLinks, data.seedDesignerLinks);
    await upsert(t, sessionsUsage, data.seedSessionsUsage);
    await upsert(t, catalogVersions, data.seedCatalogVersions);
    await upsert(t, products, data.seedProducts);
    // PK compuesta (tenant, categoría): idempotente sin upsert por id.
    await t.insert(tenantCategories).values(data.seedTenantCategories).onConflictDoNothing();
    await upsert(t, productVariants, data.seedVariants);
    await upsert(t, productSpecs, data.seedSpecs);
    await upsert(t, productCertifications, data.seedCertifications);
    await upsert(t, productAssets, data.seedAssets);
    await upsert(t, productCom, data.seedCom);
    await upsert(t, catalogChanges, data.seedCatalogChanges);
    await upsert(t, quotes, data.seedQuotes);
    await upsert(t, quoteItems, data.seedQuoteItems);
    await upsert(t, addonRequests, data.seedAddonRequests);
    await upsert(t, tenantServicePricing, data.seedServicePricing);
  });
}
