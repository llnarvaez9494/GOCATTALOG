import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { migrateDown, migrateUp } from '../migrate/runner';
import { TENANT_TABLES, GLOBAL_TABLES } from '../schema';
import { createTestDb, type TestDb } from '../testing/test-db';
import { seed } from './seed';

let t: TestDb;

beforeAll(async () => {
  t = await createTestDb();
  await migrateUp(t.ex);
});
afterAll(async () => {
  await t.close();
});

const TABLES = [...TENANT_TABLES, ...Object.keys(GLOBAL_TABLES)].sort();

/** Conteo + hash md5 del contenido de cada tabla (orden por id/code). */
async function fingerprint(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const table of TABLES) {
    const key =
      table === 'office_categories' ||
      table === 'certification_standards' ||
      table === 'asset_types'
        ? 'code'
        : table === 'auth_rate_limits'
          ? 'key'
          : table === 'tenant_categories'
            ? 'category_code'
            : 'id';
    const rows = await t.ex.query<{ n: number; h: string | null }>(
      `SELECT count(*)::int AS n, md5(string_agg(x::text, '|' ORDER BY x.${key})) AS h
         FROM public.${table} x`,
    );
    out[table] = `${String(rows[0]?.n)}:${rows[0]?.h ?? '-'}`;
  }
  return out;
}

const count = async (sql: string) =>
  (await t.ex.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${sql}`))[0]?.n;

describe('seed reproducible', () => {
  it('correrlo dos veces no duplica ni cambia nada', async () => {
    await seed(t.db);
    const first = await fingerprint();
    await seed(t.db);
    expect(await fingerprint()).toEqual(first);
  });

  it('8 productos de oficina, cada uno con variantes, ficha, certificaciones y assets', async () => {
    const products = await t.ex.query<{
      office_category: string;
      variants: number;
      specs: number;
      certs: number;
      assets: number;
    }>(
      `SELECT p.office_category,
              (SELECT count(*)::int FROM product_variants v WHERE v.product_id = p.id) AS variants,
              (SELECT count(*)::int FROM product_specs s WHERE s.product_id = p.id) AS specs,
              (SELECT count(*)::int FROM product_certifications c WHERE c.product_id = p.id) AS certs,
              (SELECT count(*)::int FROM product_assets a WHERE a.product_id = p.id) AS assets
         FROM products p ORDER BY p.sku`,
    );
    expect(products).toHaveLength(8);
    expect(products.map((p) => p.office_category).sort()).toEqual(
      [
        'acoustic',
        'benching',
        'executive_seating',
        'guest_seating',
        'meeting_table',
        'storage',
        'task_seating',
        'workstation',
      ].sort(),
    );
    for (const p of products) {
      expect(p.variants).toBeGreaterThanOrEqual(2);
      expect(p.specs).toBe(1);
      expect(p.certs).toBeGreaterThanOrEqual(2);
      expect(p.assets).toBeGreaterThanOrEqual(2);
    }
  });

  it('mezcla estados certificados/pendientes y disponibles/pendientes', async () => {
    expect(await count(`product_certifications WHERE status = 'certified'`)).toBeGreaterThan(0);
    expect(await count(`product_certifications WHERE status = 'pending'`)).toBeGreaterThan(0);
    expect(await count(`product_assets WHERE status = 'available'`)).toBeGreaterThan(0);
    expect(await count(`product_assets WHERE status = 'pending'`)).toBeGreaterThan(0);
    expect(await count(`product_specs WHERE status = 'pending'`)).toBe(2);
    expect(await count(`product_specs WHERE status = 'complete'`)).toBe(6);
  });

  it('al menos 2 productos con compra directa habilitada', async () => {
    expect(await count(`products WHERE direct_purchase_enabled`)).toBeGreaterThanOrEqual(2);
  });

  it('no genera embeddings (llegan en el Prompt 14)', async () => {
    expect(await count('product_embeddings')).toBe(0);
  });

  it('con datos cargados, down --all revierte sin errores y todo se puede reconstruir', async () => {
    expect(await migrateDown(t.ex, { all: true })).toHaveLength(18);
    const left = await t.ex.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name <> 'schema_migrations'`,
    );
    expect(left[0]?.n).toBe(0);
    await migrateUp(t.ex);
    await seed(t.db);
    expect(await count('products')).toBe(8);
  });

  it('se niega a correr en producción', async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      await expect(seed(t.db)).rejects.toThrow(/production/);
    } finally {
      process.env.NODE_ENV = previous;
    }
  });
});
