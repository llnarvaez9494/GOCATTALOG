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
  corruptPdf,
  SAMPLE_PRICE_LIST,
  SAMPLE_SPEC_SHEET,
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

async function newVersion(url: string, kind: 'xlsx' | 'pdf' | 'csv') {
  const [v] = await t.db
    .insert(schema.catalogVersions)
    .values({ tenantId: T, sourceFileUrl: url, fileKind: kind, fileName: url.slice(6) })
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

  it('PDF → propuestas con página y costo; SKU existente en el catálogo se avisa', async () => {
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
    expect((await itemsOf(dup.versionId))[0]?.warnings).toContain('sku_exists');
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
