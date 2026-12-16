import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SEED_IDS } from '../seed/data';
import { seed } from '../seed/seed';
import { createTestDb, type TestDb } from '../testing/test-db';
import { migrateDown, migrateUp } from './runner';

/**
 * 0019 reemplaza quotes.requires_installation por quotes.service_tier: true → full_service,
 * false → dropoff. El costo guardado no se toca y el DOWN devuelve el booleano derivado
 * (service_tier <> 'dropoff') sin perder ninguna fila ni costo.
 */
let t: TestDb;

beforeAll(async () => {
  t = await createTestDb();
  await migrateUp(t.ex);
  await seed(t.db);
  // Esquema de 0018 (con requires_installation) y los datos del seed.
  await migrateDown(t.ex, { steps: 1 });
});
afterAll(async () => {
  await t.close();
});

const q = <T extends Record<string, unknown>>(sql: string, params?: unknown[]) =>
  t.ex.query<T>(sql, params);

describe('0019: requires_installation → service_tier', () => {
  const ids: Record<'withInstall' | 'without' | 'draftWith', string> = {
    withInstall: '',
    without: '',
    draftWith: '',
  };

  it('mapea true → full_service y false → dropoff, conservando el costo', async () => {
    const insert = `INSERT INTO quotes (designer_id, tenant_id, status, total, requires_installation,
                      installation_cost_cents)
                    VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`;
    const d = SEED_IDS.designer;
    const m = SEED_IDS.manufacturer;
    ids.withInstall = (await q<{ id: string }>(insert, [d, m, 'submitted', 1520, true, 15000]))[0]
      ?.id as string;
    ids.without = (await q<{ id: string }>(insert, [d, m, 'submitted', 1370, false, 0]))[0]
      ?.id as string;
    ids.draftWith = (await q<{ id: string }>(insert, [d, m, 'draft', 2010, true, 64000]))[0]
      ?.id as string;

    await migrateUp(t.ex);

    const rows = await q<{ id: string; tier: string; cost: number; total: string }>(
      `SELECT id, service_tier::text AS tier, installation_cost_cents AS cost, total::text AS total
         FROM quotes WHERE id = ANY($1::uuid[])`,
      [Object.values(ids)],
    );
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(ids.withInstall)).toMatchObject({ tier: 'full_service', cost: 15000 });
    expect(byId.get(ids.without)).toMatchObject({ tier: 'dropoff', cost: 0 });
    expect(byId.get(ids.draftWith)).toMatchObject({
      tier: 'full_service',
      cost: 64000,
      total: '2010.00',
    });
    // El seed (sin instalación) queda en drop-off.
    const [seedQuote] = await q<{ tier: string }>(
      `SELECT service_tier::text AS tier FROM quotes WHERE id = $1`,
      [SEED_IDS.quote],
    );
    expect(seedQuote?.tier).toBe('dropoff');
    const cols = await q<{ n: number }>(
      `SELECT count(*)::int AS n FROM information_schema.columns
        WHERE table_name = 'quotes' AND column_name = 'requires_installation'`,
    );
    expect(cols[0]?.n).toBe(0);
    // El fabricante con cotizaciones que pedían instalación conserva una tarifa de full service.
    const pricing = await q<{ tier: string; base: number; per: number }>(
      `SELECT tier::text AS tier, base_fee_cents AS base, per_item_fee_cents AS per
         FROM tenant_service_pricing WHERE tenant_id = $1 ORDER BY tier`,
      [SEED_IDS.manufacturer],
    );
    expect(pricing).toContainEqual({ tier: 'full_service', base: 15000, per: 1500 });
  });

  it('el check exige drop-off sin costo', async () => {
    await expect(
      q(`UPDATE quotes SET service_tier = 'dropoff' WHERE id = $1`, [ids.withInstall]),
    ).rejects.toThrow();
  });

  it('DOWN: requires_installation = service_tier <> dropoff, sin perder costos', async () => {
    await q(`UPDATE quotes SET service_tier = 'white_glove' WHERE id = $1`, [ids.draftWith]);
    await migrateDown(t.ex, { steps: 1 });
    const rows = await q<{ id: string; ri: boolean; cost: number }>(
      `SELECT id, requires_installation AS ri, installation_cost_cents AS cost
         FROM quotes WHERE id = ANY($1::uuid[])`,
      [Object.values(ids)],
    );
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(ids.withInstall)).toMatchObject({ ri: true, cost: 15000 });
    expect(byId.get(ids.without)).toMatchObject({ ri: false, cost: 0 });
    expect(byId.get(ids.draftWith)).toMatchObject({ ri: true, cost: 64000 });
    // Y vuelve a subir SIN pérdida: white_glove se restaura desde la marca del DOWN.
    await migrateUp(t.ex);
    const back = await q<{ id: string; tier: string; cost: number; marked: boolean }>(
      `SELECT id, service_tier::text AS tier, installation_cost_cents AS cost,
              (payload_json ->> '_service_tier_0019') IS NOT NULL AS marked
         FROM quotes WHERE id = ANY($1::uuid[])`,
      [Object.values(ids)],
    );
    const after = new Map(back.map((r) => [r.id, r]));
    expect(after.get(ids.draftWith)).toMatchObject({
      tier: 'white_glove',
      cost: 64000,
      marked: false,
    });
    expect(after.get(ids.withInstall)).toMatchObject({ tier: 'full_service', cost: 15000 });
    expect(after.get(ids.without)).toMatchObject({ tier: 'dropoff', cost: 0 });
  });
});
