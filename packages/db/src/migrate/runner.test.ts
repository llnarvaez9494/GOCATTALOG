import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestDb, type TestDb } from '../testing/test-db';
import { schemaSnapshot } from '../testing/snapshot';
import {
  ensureTrackingTable,
  loadMigrations,
  migrateDown,
  migrateUp,
  migrationStatus,
  splitStatements,
} from './runner';

const migrations = loadMigrations();

describe('archivos de migración', () => {
  it('cada UP tiene su DOWN y el journal no tiene huecos', () => {
    expect(migrations.map((m) => m.tag)).toEqual([
      '0000_extensions',
      '0001_init',
      '0002_guards_reference',
      '0003_auth_rate_limits',
      '0004_ai_generation_log',
      '0005_manufacturer_onboarding',
      '0006_catalog_admin',
      '0007_catalog_import',
      '0008_catalog_diff',
      '0009_designer_links',
      '0010_finder_space_photos',
      '0011_finder_detection',
      '0012_product_sheet',
      '0013_finder_match',
      '0014_finder_replace',
      '0015_product_configurator',
      '0016_finder_chat',
      '0017_project_boards',
      '0018_quote_cart_checkout',
      '0019_quote_email_logistics',
    ]);
    for (const m of migrations) {
      expect(splitStatements(m.up).length).toBeGreaterThan(0);
      expect(splitStatements(m.down).length).toBeGreaterThan(0);
    }
  });
});

describe('UP y DOWN contra una base vacía', () => {
  let t: TestDb;
  /** snapshots[k] = esquema con las primeras k migraciones aplicadas. */
  const snapshots: string[][] = [];

  beforeAll(async () => {
    t = await createTestDb();
    await ensureTrackingTable(t.ex);
    snapshots.push(await schemaSnapshot(t.ex));
  });
  afterAll(async () => {
    await t.close();
  });

  it('UP crea todo desde cero, migración por migración', async () => {
    for (const m of migrations) {
      expect(await migrateUp(t.ex, { to: m.version })).toEqual([m.tag]);
      snapshots.push(await schemaSnapshot(t.ex));
    }
    expect((await migrationStatus(t.ex)).every((s) => s.applied)).toBe(true);
    expect(await migrateUp(t.ex)).toEqual([]); // nada pendiente: idempotente

    const tables = await t.ex.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
    );
    expect(tables[0]?.n).toBe(47); // 46 del esquema + schema_migrations
  });

  it('cada DOWN deja el esquema idéntico al estado anterior a su UP', async () => {
    for (let k = migrations.length; k > 0; k--) {
      const reverted = await migrateDown(t.ex, { steps: 1 });
      expect(reverted).toEqual([migrations[k - 1]?.tag]);
      expect(await schemaSnapshot(t.ex)).toEqual(snapshots[k - 1]);
    }
    expect(await migrateDown(t.ex)).toEqual([]); // nada que revertir, sin error
  });

  it('down --all revierte todo de una vez y se puede volver a subir', async () => {
    await migrateUp(t.ex);
    expect(await schemaSnapshot(t.ex)).toEqual(snapshots[migrations.length]);
    expect(await migrateDown(t.ex, { all: true })).toEqual(
      [...migrations].reverse().map((m) => m.tag),
    );
    expect(await schemaSnapshot(t.ex)).toEqual(snapshots[0]);
    await migrateUp(t.ex);
    expect(await schemaSnapshot(t.ex)).toEqual(snapshots[migrations.length]);
  });

  it('falla si un archivo ya aplicado cambió (checksum)', async () => {
    const tampered = migrations.map((m) =>
      m.version === 1 ? { ...m, sha256: 'otro-checksum' } : m,
    );
    await expect(migrationStatus(t.ex, tampered)).rejects.toThrow(/Checksum distinto/);
  });
});
