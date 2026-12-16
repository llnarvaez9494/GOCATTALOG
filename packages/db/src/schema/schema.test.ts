import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { migrateUp, TRACKING_TABLE } from '../migrate/runner';
import { seed } from '../seed/seed';
import { SEED_IDS } from '../seed/data';
import { createTestDb, pgErrorCode, type TestDb } from '../testing/test-db';
import {
  ASSET_TYPE_CODES,
  CERTIFICATION_STANDARD_CODES,
  EMBEDDING_DIMENSIONS,
  GLOBAL_TABLES,
  NULLABLE_TENANT_TABLES,
  OFFICE_CATEGORY_CODES,
  TENANT_TABLES,
} from './index';

let t: TestDb;

beforeAll(async () => {
  t = await createTestDb();
  await migrateUp(t.ex);
  await seed(t.db);
});
afterAll(async () => {
  await t.close();
});

const q = <T extends Record<string, unknown>>(sql: string, params?: unknown[]) =>
  t.ex.query<T>(sql, params);

describe('multi-tenancy: tenant_id en todas las tablas de tenant', () => {
  it('toda tabla de public está clasificada (tenant o global): ninguna se escapa', async () => {
    const rows = await q<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`,
    );
    const classified = [...TENANT_TABLES, ...Object.keys(GLOBAL_TABLES), TRACKING_TABLE].sort();
    expect(rows.map((r) => r.table_name)).toEqual(classified);
  });

  it('cada tabla de tenant tiene tenant_id uuid (NOT NULL salvo users/audit_log)', async () => {
    const rows = await q<{ table_name: string; data_type: string; is_nullable: string }>(
      `SELECT table_name, data_type, is_nullable FROM information_schema.columns
        WHERE table_schema = 'public' AND column_name = 'tenant_id'`,
    );
    const byTable = new Map(rows.map((r) => [r.table_name, r]));
    for (const table of TENANT_TABLES) {
      const col = byTable.get(table);
      expect(col, `${table} sin tenant_id`).toBeDefined();
      expect(col?.data_type).toBe('uuid');
      const nullable = (NULLABLE_TENANT_TABLES as readonly string[]).includes(table);
      expect(col?.is_nullable, table).toBe(nullable ? 'YES' : 'NO');
    }
    for (const table of Object.keys(GLOBAL_TABLES)) {
      expect(byTable.has(table), `${table} es global y no debe tener tenant_id`).toBe(false);
    }
  });

  it('cada tabla de tenant tiene un índice que EMPIEZA por tenant_id', async () => {
    const rows = await q<{ table_name: string; index_name: string }>(
      `SELECT c.relname AS table_name, i.relname AS index_name
         FROM pg_index x
         JOIN pg_class c ON c.oid = x.indrelid
         JOIN pg_class i ON i.oid = x.indexrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
         JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = x.indkey[0]
        WHERE n.nspname = 'public' AND a.attname = 'tenant_id'`,
    );
    const indexed = new Set(rows.map((r) => r.table_name));
    for (const table of TENANT_TABLES) {
      expect(indexed.has(table), `${table} sin índice (tenant_id, …)`).toBe(true);
    }
  });

  it('RLS está activo en todas las tablas (Supabase: deny-all sin políticas)', async () => {
    const rows = await q<{ relname: string }>(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity`,
    );
    expect(rows).toEqual([]);
  });

  it('un hijo no puede apuntar a un producto de OTRO tenant (FK compuesta)', async () => {
    const code = await pgErrorCode(
      q(`INSERT INTO product_variants (tenant_id, product_id) VALUES ($1, $2)`, [
        SEED_IDS.dealer,
        SEED_IDS.product(1),
      ]),
    );
    expect(code).toBe('23503');
  });
});

describe('office_category extensible sin migración destructiva', () => {
  it('es texto con FK a office_categories (no un enum de Postgres)', async () => {
    const rows = await q<{ data_type: string }>(
      `SELECT data_type FROM information_schema.columns
        WHERE table_name = 'products' AND column_name = 'office_category'`,
    );
    expect(rows[0]?.data_type).toBe('text');
    const cats = await q<{ code: string }>(
      `SELECT code FROM office_categories ORDER BY sort_order`,
    );
    expect(cats.map((c) => c.code)).toEqual([...OFFICE_CATEGORY_CODES]);
    const stds = await q<{ code: string }>(`SELECT code FROM certification_standards`);
    expect(stds.map((s) => s.code).sort()).toEqual([...CERTIFICATION_STANDARD_CODES].sort());
  });

  it('una categoría nueva es un INSERT y se usa de inmediato', async () => {
    await q(
      `INSERT INTO office_categories (code, label, sort_order) VALUES ('phone_booth', 'Phone booths', 120)`,
    );
    await q(
      `INSERT INTO products (tenant_id, sku, name, office_category, base_price)
       VALUES ($1, 'NB-PB-900', 'Quiet Booth', 'phone_booth', 9800)`,
      [SEED_IDS.manufacturer],
    );
    const code = await pgErrorCode(
      q(
        `INSERT INTO products (tenant_id, sku, name, office_category, base_price)
         VALUES ($1, 'NB-XX-999', 'Inválido', 'no_existe', 1)`,
        [SEED_IDS.manufacturer],
      ),
    );
    expect(code).toBe('23503');
  });
});

describe('stripe_events', () => {
  it('stripe_event_id tiene constraint UNIQUE y rechaza duplicados', async () => {
    const cons = await q<{ conname: string; def: string }>(
      `SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
        WHERE conrelid = 'public.stripe_events'::regclass AND contype = 'u'`,
    );
    expect(cons).toEqual([
      { conname: 'stripe_events_stripe_event_id_uq', def: 'UNIQUE (stripe_event_id)' },
    ]);
    const insert = () =>
      q(
        `INSERT INTO stripe_events (stripe_event_id, event_type, payload_json)
         VALUES ('evt_test_123', 'checkout.session.completed', '{}')`,
      );
    await insert();
    expect(await pgErrorCode(insert())).toBe('23505');
  });
});

describe('pgvector', () => {
  it('la extensión está activa y product_embeddings tiene índice HNSW coseno', async () => {
    const ext = await q<{ extname: string }>(
      `SELECT extname FROM pg_extension WHERE extname = 'vector'`,
    );
    expect(ext).toHaveLength(1);
    const idx = await q<{ indexdef: string }>(
      `SELECT indexdef FROM pg_indexes WHERE tablename = 'product_embeddings'
        AND indexname = 'product_embeddings_embedding_hnsw_idx'`,
    );
    expect(idx[0]?.indexdef).toMatch(/USING hnsw \(embedding (extensions\.)?vector_cosine_ops\)/);
    const dims = await q<{ t: string }>(
      `SELECT format_type(atttypid, atttypmod) AS t FROM pg_attribute
        WHERE attrelid = 'public.product_embeddings'::regclass AND attname = 'embedding'`,
    );
    expect(dims[0]?.t).toBe(`vector(${String(EMBEDDING_DIMENSIONS)})`);
  });

  it('acepta vectores de 1024 dimensiones y ordena por distancia coseno (<=>)', async () => {
    const v = (hot: number) =>
      `[${Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => (i === hot ? 1 : 0)).join(',')}]`;
    await t.ex
      .transaction(async (tx) => {
        await tx.query(
          `INSERT INTO product_embeddings (tenant_id, product_id, image_url, embedding)
         VALUES ($1, $2, 'a.jpg', $3::vector), ($1, $4, 'b.jpg', $5::vector)`,
          [SEED_IDS.manufacturer, SEED_IDS.product(1), v(0), SEED_IDS.product(2), v(1)],
        );
        const rows = await tx.query<{ product_id: string; d: number }>(
          `SELECT product_id, embedding <=> $1::vector AS d FROM product_embeddings ORDER BY d LIMIT 1`,
          [v(0)],
        );
        expect(rows[0]?.product_id).toBe(SEED_IDS.product(1));
        expect(Number(rows[0]?.d)).toBeCloseTo(0);
        const wrong = await pgErrorCode(
          tx.query(
            `INSERT INTO product_embeddings (tenant_id, product_id, image_url, embedding)
           VALUES ($1, $2, 'c.jpg', '[1,0,0]')`,
            [SEED_IDS.manufacturer, SEED_IDS.product(1)],
          ),
        );
        expect(wrong).toBe('22000'); // dimensión incorrecta
        throw new Rollback();
      })
      .catch((e: unknown) => {
        if (!(e instanceof Rollback)) throw e;
      });
  });
});

class Rollback extends Error {}

describe('image_generations: registro de costo de cada llamada a la IA', () => {
  const insert = (cols: string, values: unknown[]) => {
    const params = values.map((_, i) => `$${String(i + 3)}`).join(', ');
    return q(
      `INSERT INTO image_generations (tenant_id, designer_id, provider, ${cols})
       VALUES ($1, $2, 'stub', ${params})`,
      [SEED_IDS.manufacturer, SEED_IDS.designer, ...values],
    );
  };

  it('detectar y segmentar se registran sin producto (también intentos fallidos)', async () => {
    await insert('operation, cost_usd', ['detect_objects', '0.0020']);
    await insert('operation, status, error', ['segment_object', 'failed', 'timeout']);
  });

  it('replace_object exige producto y variant_hash', async () => {
    expect(await pgErrorCode(insert('operation', ['replace_object']))).toBe('23514');
    await insert('operation, product_id, variant_hash, cost_usd', [
      'replace_object',
      SEED_IDS.product(1),
      'abc123',
      '0.0400',
    ]);
  });

  it('un resultado cacheado cuesta 0; operación y estado son vocabularios cerrados', async () => {
    expect(
      await pgErrorCode(insert('operation, cached, cost_usd', ['chat_edit', true, '0.04'])),
    ).toBe('23514');
    expect(await pgErrorCode(insert('operation', ['upscale']))).toBe('23514');
    expect(await pgErrorCode(insert('operation, status', ['chat_edit', 'pending']))).toBe('23514');
  });
});

describe('historial y estados pendientes', () => {
  it('no se puede borrar ni truncar el historial de cotizaciones', async () => {
    expect(await pgErrorCode(q(`DELETE FROM quote_items`))).toBe('23001');
    expect(await pgErrorCode(q(`DELETE FROM quotes`))).toBe('23001');
    expect(await pgErrorCode(q(`TRUNCATE quotes CASCADE`))).toBe('23001');
    const n = await q<{ n: number }>(`SELECT count(*)::int AS n FROM quote_items`);
    expect(n[0]?.n).toBe(3);
  });

  it('carrito (0018): un ítem se quita solo mientras la cotización es borrador', async () => {
    const [draft] = await q<{ id: string }>(
      `INSERT INTO quotes (designer_id, tenant_id) VALUES ($1, $2) RETURNING id`,
      [SEED_IDS.designer, SEED_IDS.manufacturer],
    );
    const item = `INSERT INTO quote_items (tenant_id, quote_id, product_id, product_name, quantity, unit_price)
                  VALUES ($1, $2, $3, 'Aria Task Chair', 1, 685) RETURNING id`;
    const [line] = await q<{ id: string }>(item, [
      SEED_IDS.manufacturer,
      draft?.id,
      SEED_IDS.product(1),
    ]);
    expect(await q(`DELETE FROM quote_items WHERE id = $1 RETURNING id`, [line?.id])).toHaveLength(
      1,
    );
    // Fuera del borrador sigue siendo historial; TRUNCATE nunca.
    expect(
      await pgErrorCode(q(`DELETE FROM quote_items WHERE quote_id = $1`, [SEED_IDS.quote])),
    ).toBe('23001');
    expect(await pgErrorCode(q(`TRUNCATE quote_items CASCADE`))).toBe('23001');
    // Un solo carrito por diseñador y fabricante.
    expect(
      await pgErrorCode(
        q(`INSERT INTO quotes (designer_id, tenant_id) VALUES ($1, $2)`, [
          SEED_IDS.designer,
          SEED_IDS.manufacturer,
        ]),
      ),
    ).toBe('23505');
    // ordered ⇔ direct_purchase; instalación con costo solo si se pidió.
    expect(
      await pgErrorCode(q(`UPDATE quotes SET status = 'ordered' WHERE id = $1`, [draft?.id])),
    ).toBe('23514');
    expect(
      await pgErrorCode(
        q(`UPDATE quotes SET installation_cost_cents = 15000 WHERE id = $1`, [draft?.id]),
      ),
    ).toBe('23514');
    // Snapshots del seed (backfill/seed con la misma regla que el dominio).
    const names = await q<{ product_name: string; variant_name: string | null }>(
      `SELECT product_name, variant_name FROM quote_items WHERE quote_id = $1 ORDER BY id`,
      [SEED_IDS.quote],
    );
    expect(names).toHaveLength(3);
    expect(names.every((r) => r.product_name.length > 0 && r.variant_name !== null)).toBe(true);
  });

  it('logística y especialista (0019): tarifas por tenant/tier y consultas acotadas', async () => {
    // Seed: 3 tiers por tenant del seed; (tenant, tier) es único (upsert).
    const tiers = await q<{ tier: string; base: number; per: number }>(
      `SELECT tier::text AS tier, base_fee_cents AS base, per_item_fee_cents AS per
         FROM tenant_service_pricing WHERE tenant_id = $1 ORDER BY tier`,
      [SEED_IDS.manufacturer],
    );
    expect(tiers).toEqual([
      { tier: 'dropoff', base: 0, per: 0 },
      { tier: 'full_service', base: 15000, per: 1500 },
      { tier: 'white_glove', base: 30000, per: 2500 },
    ]);
    const pricing = `INSERT INTO tenant_service_pricing (tenant_id, tier, base_fee_cents, per_item_fee_cents)
                     VALUES ($1, $2, $3, $4)`;
    expect(await pgErrorCode(q(pricing, [SEED_IDS.manufacturer, 'full_service', 100, 10]))).toBe(
      '23505',
    );
    // drop-off nunca cobra; tarifas acotadas.
    expect(
      await pgErrorCode(
        q(
          `UPDATE tenant_service_pricing SET base_fee_cents = 100 WHERE tenant_id = $1 AND tier = 'dropoff'`,
          [SEED_IDS.manufacturer],
        ),
      ),
    ).toBe('23514');
    expect(
      await pgErrorCode(
        q(
          `UPDATE tenant_service_pricing SET per_item_fee_cents = -1 WHERE tenant_id = $1 AND tier = 'white_glove'`,
          [SEED_IDS.manufacturer],
        ),
      ),
    ).toBe('23514');

    const inquiry = `INSERT INTO specialist_inquiries (designer_id, tenant_id, product_id, quote_id, message)
                     VALUES ($1, $2, $3, $4, $5)`;
    const ok = 'Necesito saber el plazo para 40 sillas.';
    await q(inquiry, [SEED_IDS.designer, SEED_IDS.manufacturer, SEED_IDS.product(1), null, ok]);
    // Mensaje de 10 a 1000 caracteres; siempre con contexto.
    expect(
      await pgErrorCode(
        q(inquiry, [SEED_IDS.designer, SEED_IDS.manufacturer, SEED_IDS.product(1), null, 'corto']),
      ),
    ).toBe('23514');
    expect(
      await pgErrorCode(q(inquiry, [SEED_IDS.designer, SEED_IDS.manufacturer, null, null, ok])),
    ).toBe('23514');
    // El producto/cotización debe ser del mismo tenant (FK compuesta).
    expect(
      await pgErrorCode(
        q(inquiry, [SEED_IDS.designer, SEED_IDS.dealer, SEED_IDS.product(1), null, ok]),
      ),
    ).toBe('23503');
    // Respondida exige fecha de respuesta.
    expect(
      await pgErrorCode(
        q(`UPDATE specialist_inquiries SET status = 'answered' WHERE designer_id = $1`, [
          SEED_IDS.designer,
        ]),
      ),
    ).toBe('23514');
  });

  it('soft delete: products y catalog_versions tienen deleted_at; el SKU se libera al borrar', async () => {
    const cols = await q<{ table_name: string }>(
      `SELECT table_name FROM information_schema.columns
        WHERE table_schema = 'public' AND column_name = 'deleted_at' ORDER BY table_name`,
    );
    expect(cols.map((c) => c.table_name)).toEqual(['catalog_versions', 'products']);
    const sku = `INSERT INTO products (tenant_id, sku, name, office_category, base_price)
                 VALUES ($1, 'NB-TS-100', 'Duplicado', 'task_seating', 1)`;
    expect(await pgErrorCode(q(sku, [SEED_IDS.manufacturer]))).toBe('23505');

    // Al marcar deleted_at, el SKU queda libre y el registro histórico se conserva.
    await q(`UPDATE products SET deleted_at = now() WHERE sku = 'NB-PB-900'`);
    await q(
      `INSERT INTO products (tenant_id, sku, name, office_category, base_price)
       VALUES ($1, 'NB-PB-900', 'Quiet Booth v2', 'phone_booth', 9900)`,
      [SEED_IDS.manufacturer],
    );
    expect(await q(`SELECT 1 FROM products WHERE sku = 'NB-PB-900'`)).toHaveLength(2);
  });

  it('"certified" exige documento y "available" exige archivo', async () => {
    expect(
      await pgErrorCode(
        q(
          `INSERT INTO product_certifications (tenant_id, product_id, standard, status)
           VALUES ($1, $2, 'TAA', 'certified')`,
          [SEED_IDS.manufacturer, SEED_IDS.product(1)],
        ),
      ),
    ).toBe('23514');
    expect(
      await pgErrorCode(
        q(
          `INSERT INTO product_assets (tenant_id, product_id, type, status)
           VALUES ($1, $2, 'dwg', 'available')`,
          [SEED_IDS.manufacturer, SEED_IDS.product(1)],
        ),
      ),
    ).toBe('23514');
  });

  it('una ficha "complete" no puede tener campos faltantes', async () => {
    const code = await pgErrorCode(
      q(`UPDATE product_specs SET status = 'complete' WHERE product_id = $1`, [
        SEED_IDS.product(4),
      ]),
    );
    expect(code).toBe('23514');
  });

  it('fabricantes y dealers requieren tenant; diseñadores no lo llevan', async () => {
    expect(
      await pgErrorCode(
        q(
          `INSERT INTO users (role, email, email_domain) VALUES ('dealer', 'x@y.example.com', 'y.example.com')`,
        ),
      ),
    ).toBe('23514');
    expect(
      await pgErrorCode(
        q(
          `INSERT INTO users (tenant_id, role, email, email_domain)
           VALUES ($1, 'designer', 'z@y.example.com', 'y.example.com')`,
          [SEED_IDS.manufacturer],
        ),
      ),
    ).toBe('23514');
  });
});

describe('catálogo: assets y estado "pendiente" (0006)', () => {
  const P1 = () => SEED_IDS.product(1);

  it('asset_types tiene los 21 tipos base en orden', async () => {
    const rows = await q<{ code: string }>(`SELECT code FROM asset_types ORDER BY sort_order`);
    expect(rows.map((r) => r.code)).toEqual([...ASSET_TYPE_CODES]);
  });

  it('un producto con campos vacíos los expone en pending_fields (columna generada)', async () => {
    await q(
      `INSERT INTO products (tenant_id, sku, name, office_category, base_price)
       VALUES ($1, 'NB-PEND-1', 'Pendiente', 'lounge', 100)`,
      [SEED_IDS.manufacturer],
    );
    const [row] = await q<{ pending_fields: string[] }>(
      `SELECT pending_fields FROM products WHERE sku = 'NB-PEND-1'`,
    );
    expect(row?.pending_fields).toEqual([
      'type',
      'style',
      'collection_code',
      'lead_time_weeks',
      'main_image_url',
    ]);
    // Al completar un valor, deja de estar pendiente sin código de por medio.
    await q(`UPDATE products SET type = 'sofa' WHERE sku = 'NB-PEND-1'`);
    const [after] = await q<{ pending_fields: string[] }>(
      `SELECT pending_fields FROM products WHERE sku = 'NB-PEND-1'`,
    );
    expect(after?.pending_fields).not.toContain('type');
  });

  it('pending_fields es generada: no se puede escribir a mano', async () => {
    const code = await pgErrorCode(
      q(`UPDATE products SET pending_fields = '{}' WHERE id = $1`, [P1()]),
    );
    expect(code).toBe('428C9');
  });

  it('tipo de asset desconocido → FK', async () => {
    const code = await pgErrorCode(
      q(`INSERT INTO product_assets (tenant_id, product_id, type) VALUES ($1, $2, 'foo')`, [
        SEED_IDS.manufacturer,
        P1(),
      ]),
    );
    expect(code).toBe('23503');
  });

  it('un solo asset por tipo y producto', async () => {
    const code = await pgErrorCode(
      q(`INSERT INTO product_assets (tenant_id, product_id, type) VALUES ($1, $2, 'tear_sheet')`, [
        SEED_IDS.manufacturer,
        P1(),
      ]),
    );
    expect(code).toBe('23505');
  });

  it('price list disponible exige fecha de vigencia; la fecha solo vale para price list', async () => {
    const noDate = await pgErrorCode(
      q(
        `INSERT INTO product_assets (tenant_id, product_id, type, status, file_url)
         VALUES ($1, $2, 'price_list', 'available', 'https://x.example.com/p.pdf')`,
        [SEED_IDS.manufacturer, SEED_IDS.product(3)],
      ),
    );
    expect(noDate).toBe('23514');
    const wrongType = await pgErrorCode(
      q(
        `INSERT INTO product_assets (tenant_id, product_id, type, effective_date)
         VALUES ($1, $2, 'epd', '2026-01-01')`,
        [SEED_IDS.manufacturer, SEED_IDS.product(3)],
      ),
    );
    expect(wrongType).toBe('23514');
  });
});

describe('importación de catálogo: versiones y bandeja de propuestas (0007)', () => {
  const T = () => SEED_IDS.manufacturer;
  const newVersion = async (tenant = T()) => {
    const [row] = await q<{ id: string }>(
      `INSERT INTO catalog_versions (tenant_id, source_file_url, file_kind)
       VALUES ($1, 'https://files.example.com/x.pdf', 'pdf') RETURNING id`,
      [tenant],
    );
    return row?.id ?? '';
  };
  const item = (version: string, sort: number, status = 'pending') =>
    q(
      `INSERT INTO catalog_import_items (tenant_id, version_id, sort, source_ref, data, status)
       VALUES ($1, $2, $3, '{"kind":"pdf","page":1}', '{}', $4)`,
      [T(), version, sort, status],
    );

  it('la versión del seed (anterior a la importación) quedó "ready"', async () => {
    const [row] = await q<{ status: string; stage: string; finished_at: Date | null }>(
      `SELECT status, stage, finished_at FROM catalog_versions WHERE id = $1`,
      [SEED_IDS.catalogVersion],
    );
    expect(row?.status).toBe('ready');
    expect(row?.stage).toBe('done');
    expect(row?.finished_at).not.toBeNull();
  });

  it('una versión nueva nace "processing"; "failed" exige motivo y fecha de fin', async () => {
    const v = await newVersion();
    const [row] = await q<{ status: string; stage: string; progress: number }>(
      `SELECT status, stage, progress FROM catalog_versions WHERE id = $1`,
      [v],
    );
    expect(row).toEqual({ status: 'processing', stage: 'queued', progress: 0 });
    const noReason = await pgErrorCode(
      q(`UPDATE catalog_versions SET status = 'failed', finished_at = now() WHERE id = $1`, [v]),
    );
    expect(noReason).toBe('23514');
    const badReason = await pgErrorCode(
      q(
        `UPDATE catalog_versions SET status = 'failed', failure_reason = 'oops', finished_at = now() WHERE id = $1`,
        [v],
      ),
    );
    expect(badReason).toBe('23514');
    const noFinish = await pgErrorCode(
      q(`UPDATE catalog_versions SET status = 'ready' WHERE id = $1`, [v]),
    );
    expect(noFinish).toBe('23514');
    await q(
      `UPDATE catalog_versions SET status = 'failed', failure_reason = 'corrupt_file', finished_at = now() WHERE id = $1`,
      [v],
    );
  });

  it('un ítem aprobado exige producto; uno decidido exige fecha', async () => {
    const v = await newVersion();
    expect(await pgErrorCode(item(v, 0, 'approved'))).toBe('23514');
    expect(await pgErrorCode(item(v, 1, 'rejected'))).toBe('23514');
    await item(v, 2);
    expect(await pgErrorCode(item(v, 2))).toBe('23505'); // orden único por versión
  });

  it('borrar la versión borra sus propuestas; la FK de versión respeta el tenant', async () => {
    const v = await newVersion();
    await item(v, 0);
    await q(`DELETE FROM catalog_versions WHERE id = $1`, [v]);
    const [n] = await q<{ n: number }>(
      `SELECT count(*)::int AS n FROM catalog_import_items WHERE version_id = $1`,
      [v],
    );
    expect(n?.n).toBe(0);
    const other = await newVersion(SEED_IDS.dealer);
    const cross = await pgErrorCode(
      q(
        `INSERT INTO catalog_import_items (tenant_id, version_id, sort, source_ref, data)
         VALUES ($1, $2, 0, '{}', '{}')`,
        [T(), other],
      ),
    );
    expect(cross).toBe('23503');
  });
});

describe('actualización de catálogo: diferencias y deshacer (0008)', () => {
  const T = () => SEED_IDS.manufacturer;
  const version = async () => {
    const [row] = await q<{ id: string }>(
      `INSERT INTO catalog_versions (tenant_id, source_file_url, file_kind)
       VALUES ($1, 'https://files.example.com/x.xlsx', 'xlsx') RETURNING id`,
      [T()],
    );
    return row?.id ?? '';
  };
  const item = (v: string, sort: number, kind: string, productId: string | null, base = false) =>
    q(
      `INSERT INTO catalog_import_items
         (tenant_id, version_id, sort, source_ref, data, change_kind, product_id,
          base_snapshot, base_product_updated_at)
       VALUES ($1, $2, $3, '{"kind":"sheet","sheet":"A","row":2}', '{}', $4, $5,
          ${base ? `'{}'::jsonb, now()` : 'null, null'})`,
      [T(), v, sort, kind, productId],
    );

  it('una versión nace "partial" y el alcance solo admite full/partial', async () => {
    const v = await version();
    const [row] = await q<{ scope: string }>(`SELECT scope FROM catalog_versions WHERE id = $1`, [
      v,
    ]);
    expect(row?.scope).toBe('partial');
    expect(
      await pgErrorCode(q(`UPDATE catalog_versions SET scope = 'all' WHERE id = $1`, [v])),
    ).toBe('23514');
  });

  it('un modificado exige producto y foto; un nuevo pendiente no apunta a producto', async () => {
    const v = await version();
    const p = SEED_IDS.product(1);
    expect(await pgErrorCode(item(v, 0, 'modified', null, true))).toBe('23514');
    expect(await pgErrorCode(item(v, 1, 'modified', p, false))).toBe('23514');
    expect(await pgErrorCode(item(v, 2, 'new', p, false))).toBe('23514');
    await item(v, 3, 'modified', p, true);
    await item(v, 4, 'new', null, false);
  });

  it('aprobado exige fecha de aplicación; "deshecho" exige aprobado', async () => {
    const v = await version();
    const p = SEED_IDS.product(1);
    await item(v, 0, 'modified', p, true);
    expect(
      await pgErrorCode(
        q(
          `UPDATE catalog_import_items SET status = 'approved', decided_at = now() WHERE version_id = $1`,
          [v],
        ),
      ),
    ).toBe('23514');
    expect(
      await pgErrorCode(
        q(`UPDATE catalog_import_items SET reverted_at = now() WHERE version_id = $1`, [v]),
      ),
    ).toBe('23514');
  });
});

describe('vínculo diseñador ↔ tenant: intentos e historial (0009)', () => {
  const L = () => SEED_IDS.designerLink;
  const T = () => SEED_IDS.manufacturer;

  it('nuevo estado definitively_rejected, política por defecto y máximo 2 intentos', async () => {
    await q(`UPDATE designer_links SET status = 'definitively_rejected' WHERE id = $1`, [L()]);
    expect(
      await pgErrorCode(q(`UPDATE designer_links SET attempts = 3 WHERE id = $1`, [L()])),
    ).toBe('23514');
    const [tenant] = await q<{ approval_policy: string; link_requirements: string }>(
      `INSERT INTO tenants (name, contact_email) VALUES ('X', 'x@x.example.com')
       RETURNING approval_policy, link_requirements`,
    );
    expect(tenant).toEqual({
      approval_policy: 'auto_verified_domain',
      link_requirements: 'basic_optional_evidence',
    });
  });

  it('una invitación (intento 0) no cuenta; una solicitud es intento 1..2', async () => {
    const insert = (attempt: number, source: string) =>
      q(
        `INSERT INTO designer_link_requests (tenant_id, link_id, attempt_no, source, profile_json)
         VALUES ($1, $2, $3, $4, '{}')`,
        [T(), L(), attempt, source],
      );
    expect(await pgErrorCode(insert(0, 'request'))).toBe('23514');
    expect(await pgErrorCode(insert(1, 'invitation'))).toBe('23514');
    expect(await pgErrorCode(insert(3, 'request'))).toBe('23514');
    await insert(1, 'request');
    await insert(0, 'invitation');
  });

  it('el historial de transiciones es inmutable y el actor "system" no tiene usuario', async () => {
    const event = (actorKind: string, actorId: string | null) =>
      q<{ id: string }>(
        `INSERT INTO designer_link_events
           (tenant_id, link_id, from_status, to_status, action, actor_id, actor_kind)
         VALUES ($1, $2, 'pending', 'approved', 'auto_approve', $3, $4) RETURNING id`,
        [T(), L(), actorId, actorKind],
      );
    expect(await pgErrorCode(event('system', SEED_IDS.manufacturerUser))).toBe('23514');
    expect(await pgErrorCode(event('tenant', null))).toBe('23514');
    const [row] = await event('system', null);
    expect(
      await pgErrorCode(q(`UPDATE designer_link_events SET note = 'x' WHERE id = $1`, [row?.id])),
    ).toBe('23001');
    expect(await pgErrorCode(q(`DELETE FROM designer_link_events WHERE id = $1`, [row?.id]))).toBe(
      '23001',
    );
  });
});
