import {
  createHeuristicExtraction,
  silentLogger,
  type ExtractionBackend,
} from '@gocattalog/ai-provider';
import { eq, schema } from '@gocattalog/db';
import { createTestDb, migrateUp, seed, SEED_IDS, type TestDb } from '@gocattalog/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createImportDispatcher } from './dispatcher';
import { markImportFailed, runCatalogImport, type ImportDeps } from './pipeline';
import {
  buildSpecSheetPdf,
  buildXlsx,
  catalogV2Sheets,
  corruptPdf,
  SAMPLE_PRICE_LIST,
  SAMPLE_SPEC_SHEET,
  seedCatalogSheets,
} from './testing/fixtures';

let t: TestDb;
const files = new Map<string, Uint8Array>();
const T = SEED_IDS.manufacturer;

beforeAll(async () => {
  t = await createTestDb();
  await migrateUp(t.ex);
  await seed(t.db);
  files.set('mem://price.xlsx', await buildXlsx(SAMPLE_PRICE_LIST));
  files.set('mem://sheet.pdf', await buildSpecSheetPdf(SAMPLE_SPEC_SHEET));
  files.set('mem://corrupt.pdf', corruptPdf());
  files.set('mem://seed.xlsx', await buildXlsx(seedCatalogSheets()));
  files.set('mem://v2.xlsx', await buildXlsx(catalogV2Sheets()));
});
afterAll(async () => {
  await t.close();
});

const deps = (extractor: ExtractionBackend = createHeuristicExtraction()): ImportDeps => ({
  db: t.db,
  readSource: (url) => Promise.resolve(files.get(url) ?? null),
  extractor,
  logger: silentLogger,
  now: () => new Date(),
});

async function newVersion(
  url: string,
  kind: 'xlsx' | 'pdf' | 'csv',
  scope: 'full' | 'partial' = 'partial',
) {
  const [v] = await t.db
    .insert(schema.catalogVersions)
    .values({ tenantId: T, sourceFileUrl: url, fileKind: kind, fileName: url.slice(6), scope })
    .returning();
  if (!v) throw new Error('no version');
  return { tenantId: T, versionId: v.id };
}

const versionOf = async (id: string) =>
  (await t.db.select().from(schema.catalogVersions).where(eq(schema.catalogVersions.id, id)))[0];
const itemsOf = (id: string) =>
  t.db
    .select()
    .from(schema.catalogImportItems)
    .where(eq(schema.catalogImportItems.versionId, id))
    .orderBy(schema.catalogImportItems.sort);

describe('runCatalogImport', () => {
  it('Excel → versión ready con 10 propuestas pendientes', async () => {
    const job = await newVersion('mem://price.xlsx', 'xlsx');
    expect(await runCatalogImport(deps(), job)).toBe('ready');
    const v = await versionOf(job.versionId);
    expect(v).toMatchObject({
      status: 'ready',
      stage: 'done',
      progress: 100,
      itemCount: 10,
      extractor: 'tabular:xlsx',
    });
    expect(v?.finishedAt).not.toBeNull();
    const items = await itemsOf(job.versionId);
    expect(items).toHaveLength(10);
    expect(items.every((i) => i.status === 'pending')).toBe(true);
    expect(items[0]?.sourceRef).toEqual({ kind: 'sheet', sheet: 'Price List 2026', row: 5 });
    // "Harbor Sofa" es lounge: el tenant no tiene esa categoría habilitada.
    expect(items[9]?.warnings).toContain('category_not_allowed');
  });

  it('idempotente: una versión que ya no está "processing" no se vuelve a procesar', async () => {
    const job = await newVersion('mem://price.xlsx', 'xlsx');
    await runCatalogImport(deps(), job);
    expect(await runCatalogImport(deps(), job)).toBe('skipped');
    expect(await itemsOf(job.versionId)).toHaveLength(10);
  });

  it('PDF → propuestas con página y costo; un SKU existente se compara (modificado)', async () => {
    const job = await newVersion('mem://sheet.pdf', 'pdf');
    expect(await runCatalogImport(deps(), job)).toBe('ready');
    const items = await itemsOf(job.versionId);
    expect(items.map((i) => i.sourceRef)).toEqual([
      { kind: 'pdf', page: 1 },
      { kind: 'pdf', page: 1 },
      { kind: 'pdf', page: 2 },
    ]);
    expect((await versionOf(job.versionId))?.extractor).toBe('heuristic');

    files.set(
      'mem://dup.xlsx',
      await buildXlsx([
        {
          name: 'S',
          rows: [
            ['SKU', 'Name', 'Price'],
            ['NB-TS-100', 'Dup', '$10'],
          ],
        },
      ]),
    );
    const dup = await newVersion('mem://dup.xlsx', 'xlsx');
    await runCatalogImport(deps(), dup);
    const [dupItem] = await itemsOf(dup.versionId);
    expect(dupItem?.warnings).not.toContain('sku_exists');
    expect(dupItem).toMatchObject({ changeKind: 'modified', productId: SEED_IDS.product(1) });
    expect((dupItem?.changes as { field: string }[]).map((c) => c.field)).toEqual([
      'name',
      'base_price',
    ]);
  });

  it('PDF corrupto → failed/corrupt_file sin propuestas ni productos nuevos', async () => {
    const before = await t.db.$count(schema.products);
    const job = await newVersion('mem://corrupt.pdf', 'pdf');
    expect(await runCatalogImport(deps(), job)).toBe('failed');
    const v = await versionOf(job.versionId);
    expect(v).toMatchObject({ status: 'failed', failureReason: 'corrupt_file' });
    expect(await itemsOf(job.versionId)).toHaveLength(0);
    expect(await t.db.$count(schema.products)).toBe(before);
  });

  it('archivo inexistente → file_missing; error transitorio → se relanza y sigue processing', async () => {
    const gone = await newVersion('mem://gone.pdf', 'pdf');
    await runCatalogImport(deps(), gone);
    expect((await versionOf(gone.versionId))?.failureReason).toBe('file_missing');

    const flaky: ExtractionBackend = {
      name: 'flaky',
      extractCatalog: () => Promise.reject(new Error('503 upstream')),
    };
    const job = await newVersion('mem://sheet.pdf', 'pdf');
    await expect(runCatalogImport(deps(flaky), job)).rejects.toThrow('503');
    expect((await versionOf(job.versionId))?.status).toBe('processing');
    await markImportFailed(t.db, job, 'extraction_unavailable', '503 upstream');
    expect(await versionOf(job.versionId)).toMatchObject({
      status: 'failed',
      failureReason: 'extraction_unavailable',
    });
  });
});

describe('dispatcher', () => {
  it('sin Redis corre en el proceso; un error inesperado deja la versión failed/internal_error', async () => {
    const boom: ExtractionBackend = {
      name: 'boom',
      extractCatalog: () => Promise.reject(new Error('boom')),
    };
    const d = createImportDispatcher({ env: {}, deps: () => deps(boom) });
    expect(d.mode).toBe('inline');
    const job = await newVersion('mem://sheet.pdf', 'pdf');
    await d.dispatch(job);
    await d.idle();
    expect(await versionOf(job.versionId)).toMatchObject({
      status: 'failed',
      failureReason: 'internal_error',
    });
  });

  it('con CATALOG_IMPORT_REQUIRE_QUEUE y sin Redis, despachar falla (la subida responde 503)', async () => {
    const d = createImportDispatcher({
      env: { CATALOG_IMPORT_REQUIRE_QUEUE: '1' },
      deps: () => deps(),
    });
    expect(d.mode).toBe('unavailable');
    await expect(d.dispatch({ tenantId: T, versionId: SEED_IDS.catalogVersion })).rejects.toThrow();
  });

  it('con productor de cola: encola con jobId estable (sin ":")', async () => {
    const added: { jobId: string }[] = [];
    const d = createImportDispatcher({
      env: {},
      deps: () => deps(),
      producer: {
        queueName: 'q',
        add: (_d, o) => {
          added.push(o);
          return Promise.resolve();
        },
        close: () => Promise.resolve(),
      },
    });
    await d.dispatch({ tenantId: T, versionId: SEED_IDS.catalogVersion });
    expect(d.mode).toBe('queue');
    expect(added).toEqual([{ jobId: `import-${SEED_IDS.catalogVersion}` }]);
  });
});

describe('diferencias contra el catálogo vigente (Prompt 09)', () => {
  const kinds = async (versionId: string) => {
    const counts: Record<string, number> = {};
    for (const i of await itemsOf(versionId))
      counts[i.changeKind] = (counts[i.changeKind] ?? 0) + 1;
    return counts;
  };
  const productState = () =>
    t.db
      .select({
        sku: schema.products.sku,
        name: schema.products.name,
        price: schema.products.basePrice,
        status: schema.products.status,
        updatedAt: schema.products.updatedAt,
      })
      .from(schema.products)
      .orderBy(schema.products.sku);

  it('el catálogo vigente subido completo → 0 cambios (8 sin cambios)', async () => {
    const job = await newVersion('mem://seed.xlsx', 'xlsx', 'full');
    expect(await runCatalogImport(deps(), job)).toBe('ready');
    expect(await kinds(job.versionId)).toEqual({ unchanged: 8 });
    expect((await versionOf(job.versionId))?.scope).toBe('full');
  });

  it('v2 completo → 1 nuevo, 3 modificados, 1 descontinuado, 4 sin cambios; nada se aplica', async () => {
    const before = await productState();
    const job = await newVersion('mem://v2.xlsx', 'xlsx', 'full');
    await runCatalogImport(deps(), job);
    expect(await kinds(job.versionId)).toEqual({
      new: 1,
      modified: 3,
      discontinued: 1,
      unchanged: 4,
    });
    const items = await itemsOf(job.versionId);
    const bySku = (sku: string) =>
      items.find((i) => (i.data as { identification: { sku: string } }).identification.sku === sku);
    expect(bySku('NB-GS-300')?.anomalies).toEqual([
      {
        rule: 'price_jump',
        severity: 'warning',
        field: 'base_price',
        detail: { before: '395.00', after: '3950.00', ratio: 10 },
      },
    ]);
    expect(bySku('NB-TS-100')?.anomalies).toMatchObject([
      {
        rule: 'certification_removed',
        severity: 'critical',
        detail: { standard: 'ANSI_BIFMA_X5_1' },
      },
    ]);
    expect(bySku('NB-EX-200')?.changes).toEqual([
      { field: 'name', before: 'Summit Executive Chair', after: 'Summit Executive Chair II' },
      { field: 'lead_time_weeks', before: 6, after: 8 },
    ]);
    const gone = bySku('NB-ST-700');
    expect(gone).toMatchObject({
      changeKind: 'discontinued',
      sourceRef: { kind: 'absent' },
      productId: SEED_IDS.product(7),
    });
    expect(gone?.anomalies).toMatchObject([
      { rule: 'discontinue_in_open_quotes', detail: { quotes: 1 } },
    ]);
    expect(gone?.baseSnapshot).toMatchObject({ sku: 'NB-ST-700', status: 'active' });
    // La importación solo propone: el catálogo queda idéntico.
    expect(await productState()).toEqual(before);
  });

  it('parcial (o PDF) → nunca propone descontinuados', async () => {
    const job = await newVersion('mem://v2.xlsx', 'xlsx', 'partial');
    await runCatalogImport(deps(), job);
    expect((await kinds(job.versionId)).discontinued).toBeUndefined();
  });

  it('archivo recortado por el límite de ítems → pasa a parcial, sin descontinuados', async () => {
    const job = await newVersion('mem://v2.xlsx', 'xlsx', 'full');
    await runCatalogImport({ ...deps(), limits: { maxItems: 3 } }, job);
    expect((await versionOf(job.versionId))?.scope).toBe('partial');
    expect((await kinds(job.versionId)).discontinued).toBeUndefined();
  });
});
