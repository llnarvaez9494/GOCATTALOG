import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SEED_IDS } from '../seed/data';
import { seed } from '../seed/seed';
import { createTestDb, type TestDb } from '../testing/test-db';
import { migrateDown, migrateUp } from './runner';

/**
 * 0018 crea el índice único "un borrador por diseñador y fabricante". Una base real puede traer
 * borradores duplicados de antes (dos addToQuote simultáneos): la migración debe consolidarlos
 * en vez de fallar al crear el índice.
 */
let t: TestDb;

beforeAll(async () => {
  t = await createTestDb();
  await migrateUp(t.ex);
  await seed(t.db);
  // Volver al esquema previo a 0018 (con los datos del seed) para fabricar el caso: 0019 y 0018.
  await migrateDown(t.ex, { steps: 2 });
});
afterAll(async () => {
  await t.close();
});

const q = <T extends Record<string, unknown>>(sql: string, params?: unknown[]) =>
  t.ex.query<T>(sql, params);

describe('0018: borradores duplicados', () => {
  it('consolida en el más antiguo: ítems movidos, el resto cancelled, total recalculado', async () => {
    const draft = `INSERT INTO quotes (designer_id, tenant_id, created_at)
                   VALUES ($1, $2, $3) RETURNING id`;
    const [older] = await q<{ id: string }>(draft, [
      SEED_IDS.designer,
      SEED_IDS.manufacturer,
      '2026-01-01T00:00:00Z',
    ]);
    const [newer] = await q<{ id: string }>(draft, [
      SEED_IDS.designer,
      SEED_IDS.manufacturer,
      '2026-01-02T00:00:00Z',
    ]);
    const item = `INSERT INTO quote_items (tenant_id, quote_id, product_id, quantity, unit_price)
                  VALUES ($1, $2, $3, $4, $5)`;
    await q(item, [SEED_IDS.manufacturer, older?.id, SEED_IDS.product(1), 2, 685]);
    await q(item, [SEED_IDS.manufacturer, newer?.id, SEED_IDS.product(2), 1, 1280]);

    await migrateUp(t.ex);

    const quotes = await q<{ id: string; status: string; total: string }>(
      `SELECT id, status::text AS status, total::text AS total FROM quotes WHERE id IN ($1, $2)`,
      [older?.id, newer?.id],
    );
    const byId = new Map(quotes.map((r) => [r.id, r]));
    expect(byId.get(older?.id ?? '')).toMatchObject({ status: 'draft', total: '2650.00' });
    expect(byId.get(newer?.id ?? '')).toMatchObject({ status: 'cancelled', total: '0.00' });
    const items = await q<{ quote_id: string; product_name: string }>(
      `SELECT quote_id, product_name FROM quote_items WHERE quote_id IN ($1, $2) ORDER BY unit_price`,
      [older?.id, newer?.id],
    );
    expect(items).toHaveLength(2);
    expect(items.every((i) => i.quote_id === older?.id)).toBe(true);
    // El backfill de snapshots también cubrió los ítems movidos.
    expect(items.map((i) => i.product_name)).toEqual(['Aria Task Chair', expect.any(String)]);
  });
});
