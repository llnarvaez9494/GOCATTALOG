import { createTestDb, migrateUp, seed, SEED_IDS, type TestDb } from '@gocattalog/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createAI } from './client';
import { createDbCostRecorder } from './cost';
import { silentLogger } from './logger';
import { createMemoryStorage } from './storage';
import type { AIScope } from './types';

let t: TestDb;
const scope: AIScope = { tenantId: SEED_IDS.manufacturer, designerId: SEED_IDS.designer };

beforeAll(async () => {
  t = await createTestDb();
  await migrateUp(t.ex);
  await seed(t.db);
});
afterAll(async () => {
  await t.close();
});

describe('image_generations: cada llamada registra su costo (stub, sin keys)', () => {
  it('detectar, segmentar, reemplazar (miss + hit) y editar quedan en la tabla', async () => {
    const ai = createAI({
      env: { AI_STUB_LATENCY_MS: '0' },
      db: t.db,
      storage: createMemoryStorage(),
      logger: silentLogger,
    });
    const p = ai.forScope(scope);
    const room = 'https://img.example.com/room.jpg';
    await p.detectObjects(room, ['office chair']);
    const mask = await p.segmentObject(room, { x: 0.1, y: 0.1, width: 0.2, height: 0.2 });
    const opts = { productId: SEED_IDS.product(1), variant: { finish: 'oak' } };
    const r1 = await p.replaceObject(room, mask, 'https://img.example.com/chair.png', opts);
    const r2 = await p.replaceObject(room, mask, 'https://img.example.com/chair.png', opts);
    expect(r2).toBe(r1);
    await p.chatEdit(r1, 'warmer light');
    await ai.close();

    const rows = await t.ex.query<{
      operation: string;
      provider: string;
      cost_usd: string;
      cached: boolean;
      status: string;
      product_id: string | null;
      tenant_id: string;
    }>(
      `SELECT operation, provider, cost_usd, cached, status, product_id, tenant_id
         FROM image_generations ORDER BY created_at, id`,
    );
    expect(rows.map((r) => [r.operation, r.provider, r.cost_usd, r.cached, r.status])).toEqual([
      ['detect_objects', 'stub', '0.0020', false, 'succeeded'],
      ['segment_object', 'stub', '0.0010', false, 'succeeded'],
      ['replace_object', 'stub', '0.0400', false, 'succeeded'],
      ['replace_object', 'stub', '0.0000', true, 'succeeded'], // acierto de cache: costo 0
      ['chat_edit', 'stub', '0.0400', false, 'succeeded'],
    ]);
    expect(rows.every((r) => r.tenant_id === SEED_IDS.manufacturer)).toBe(true);
    expect(rows.filter((r) => r.product_id === SEED_IDS.product(1))).toHaveLength(2);
  });

  it('un intento fallido también deja fila (status failed, costo 0, motivo)', async () => {
    await createDbCostRecorder(t.db).record({
      scope,
      operation: 'chat_edit',
      provider: 'flux:flux-3.1-image',
      costUsd: 0,
      cached: false,
      status: 'failed',
      jobId: '42',
      error: 'flux: Content Moderated',
    });
    const rows = await t.ex.query<{ status: string; error: string; job_id: string }>(
      `SELECT status, error, job_id FROM image_generations WHERE status = 'failed'`,
    );
    expect(rows).toEqual([{ status: 'failed', error: 'flux: Content Moderated', job_id: '42' }]);
  });
});
