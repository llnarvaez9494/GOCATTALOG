import { createImportDispatcher } from '@gocattalog/catalog-import';
import {
  buildCsv,
  buildSpecSheetPdf,
  buildXlsx,
  corruptPdf,
  SAMPLE_PRICE_LIST,
  SAMPLE_SPEC_SHEET,
} from '@gocattalog/catalog-import/testing';
import { eq, schema } from '@gocattalog/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AUDIT_ACTIONS } from './audit';
import { handleCatalogImportUpload } from './catalog-import/upload';
import { IMPORT_ERRORS } from './routers/catalog-import';
import {
  createHarness,
  expectTRPCError,
  RIVAL,
  SEED_EMAILS,
  type Harness,
} from './testing/harness';

let h: Harness;
let priceList: Uint8Array;
let specSheet: Uint8Array;

beforeAll(async () => {
  h = await createHarness();
  priceList = await buildXlsx(SAMPLE_PRICE_LIST);
  specSheet = await buildSpecSheetPdf(SAMPLE_SPEC_SHEET);
});
afterAll(async () => {
  await h.close();
});

const maker = () => h.caller(h.tokenFor(SEED_EMAILS.manufacturer));

async function upload(
  bytes: Uint8Array,
  name: string,
  email: string | null = SEED_EMAILS.manufacturer,
  headers: Record<string, string> = {},
) {
  const body = new FormData();
  body.append('file', new Blob([new Uint8Array(bytes)]), name);
  const res = await handleCatalogImportUpload(
    h.services,
    new Request('http://localhost/api/uploads/catalog-import', {
      method: 'POST',
      body,
      headers: { ...(email ? { authorization: `Bearer ${h.tokenFor(email)}` } : {}), ...headers },
    }),
  );
  await h.services.imports.idle();
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function importReady(bytes: Uint8Array, name: string) {
  const res = await upload(bytes, name);
  expect(res.status).toBe(202);
  const versionId = res.body.versionId as string;
  return { versionId, ...(await maker().catalogImport.get({ versionId })) };
}

describe('subida del catálogo', () => {
  it('Excel → versión en Storage (privado) + catalog_versions processing → ready con 10 propuestas', async () => {
    const res = await upload(priceList, 'northbeam-2026.xlsx');
    expect(res.status).toBe(202);
    expect(res.body.fileKind).toBe('xlsx');
    const versionId = res.body.versionId as string;
    const [row] = await h.t.db
      .select()
      .from(schema.catalogVersions)
      .where(eq(schema.catalogVersions.id, versionId));
    expect(row?.sourceFileUrl).toMatch(
      /^memory:\/\/catalog-imports\/[0-9a-f-]+\/import-[0-9a-f-]+\.xlsx$/,
    );
    expect(row?.fileName).toBe('northbeam-2026.xlsx');
    const { version, items } = await maker().catalogImport.get({ versionId });
    expect(version).toMatchObject({ status: 'ready', progress: 100, itemCount: 10 });
    expect(items).toHaveLength(10);
    expect(items[0]?.sourceRef).toEqual({ kind: 'sheet', sheet: 'Price List 2026', row: 5 });
    expect(items.every((i) => i.status === 'pending')).toBe(true);
  });

  it('PDF → propuestas con página de origen y certificaciones mapeadas', async () => {
    const { items } = await importReady(specSheet, 'spec-sheet.pdf');
    expect(items.map((i) => i.sourceRef)).toEqual([
      { kind: 'pdf', page: 1 },
      { kind: 'pdf', page: 1 },
      { kind: 'pdf', page: 2 },
    ]);
    expect(items[0]?.data.compliance.certifications.map((c) => c.standard)).toEqual([
      'ANSI_BIFMA_X5_1',
      'LEVEL_2',
    ]);
    expect(items[0]?.warnings).toContain('image_pending');
  });

  it('PDF corrupto → failed con motivo; columnas irreconocibles → failed con motivo', async () => {
    const bad = await upload(corruptPdf(), 'roto.pdf');
    expect(bad.status).toBe(202);
    const p = await maker().catalogImport.progress({ versionId: bad.body.versionId as string });
    expect(p).toMatchObject({ status: 'failed', failureReason: 'corrupt_file', retryable: false });

    const cols = await upload(
      buildCsv([
        ['Foo', 'Bar'],
        ['1', '2'],
      ]),
      'raro.csv',
    );
    const q = await maker().catalogImport.progress({ versionId: cols.body.versionId as string });
    expect(q).toMatchObject({ status: 'failed', failureReason: 'unrecognized_columns' });
  });

  it('valida tipo y tamaño: .xls viejo, ejecutable, SVG → 415; demasiado grande → 413', async () => {
    const xls = await upload(
      Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
      'a.xls',
    );
    expect(xls).toMatchObject({ status: 415, body: { error: 'LEGACY_XLS' } });
    expect((await upload(Uint8Array.from([0x4d, 0x5a, 0x90, 0]), 'a.csv')).status).toBe(415);
    expect((await upload(new TextEncoder().encode('<svg/>'), 'a.svg')).status).toBe(415);
    const big = await upload(priceList, 'x.xlsx', SEED_EMAILS.manufacturer, {
      'content-length': String(60 * 1024 * 1024),
    });
    expect(big.status).toBe(413);
    // CSV de más de 10 MB (su límite), aunque esté por debajo del máximo general de 50 MB.
    const row = 'NB-X-1,Silla,Task chair,100\n';
    const csv = new TextEncoder().encode(
      `SKU,Name,Category,Price\n${row.repeat(Math.ceil((10 * 1024 * 1024) / row.length) + 1)}`,
    );
    expect((await upload(csv, 'big.csv')).status).toBe(413);
  });

  it('solo un fabricante verificado: sin sesión 401, dealer 403', async () => {
    expect((await upload(priceList, 'a.xlsx', null)).status).toBe(401);
    expect((await upload(priceList, 'a.xlsx', SEED_EMAILS.dealer)).status).toBe(403);
  });

  it('sin cola en producción → 503 y la versión queda failed/queue_unavailable (reintentable)', async () => {
    const original = h.services.imports;
    h.services.imports = createImportDispatcher({
      env: { CATALOG_IMPORT_REQUIRE_QUEUE: '1' },
      deps: () => {
        throw new Error('no se usa');
      },
    });
    try {
      const res = await upload(priceList, 'a.xlsx');
      expect(res.status).toBe(503);
      const p = await maker().catalogImport.progress({ versionId: res.body.versionId as string });
      expect(p).toMatchObject({
        status: 'failed',
        failureReason: 'queue_unavailable',
        retryable: true,
      });
      h.services.imports = original;
      await maker().catalogImport.retry({ versionId: res.body.versionId as string });
      await h.services.imports.idle();
      const r = await maker().catalogImport.progress({ versionId: res.body.versionId as string });
      expect(r).toMatchObject({ status: 'ready', itemCount: 10 });
    } finally {
      h.services.imports = original;
    }
  });

  it('una versión colgada más de 15 min pasa a failed/timeout', async () => {
    const res = await upload(priceList, 'a.xlsx');
    const versionId = res.body.versionId as string;
    await h.t.db
      .update(schema.catalogVersions)
      .set({
        status: 'processing',
        stage: 'extracting',
        finishedAt: null,
        startedAt: new Date('2026-12-09T14:00:00Z'),
      })
      .where(eq(schema.catalogVersions.id, versionId));
    expect(await maker().catalogImport.progress({ versionId })).toMatchObject({
      status: 'failed',
      failureReason: 'timeout',
      retryable: true,
    });
  });
});

describe('bandeja de propuestas', () => {
  it('editar en línea recalcula los avisos; una edición vieja da conflicto', async () => {
    const { versionId, items } = await importReady(
      buildCsv([
        ['SKU', 'Name', 'Category', 'Price'],
        ['', 'Chair without SKU', 'Task chair', ''],
      ]),
      'falta.csv',
    );
    const item = items[0];
    if (!item) throw new Error('sin ítem');
    expect(item.warnings).toEqual(expect.arrayContaining(['sku_missing', 'price_missing']));
    expect(item.missing).toEqual(['sku', 'basePrice']);
    const data = {
      ...item.data,
      identification: { ...item.data.identification, sku: 'NB-NEW-1' },
      commercial: { ...item.data.commercial, basePrice: 450 },
    };
    const updated = await maker().catalogImport.updateItem({
      versionId,
      itemId: item.id,
      expectedUpdatedAt: item.updatedAt,
      data,
    });
    expect(updated.warnings).not.toContain('sku_missing');
    expect(updated.warnings).not.toContain('price_missing');
    expect(updated.missing).toEqual([]);
    await expectTRPCError(
      maker().catalogImport.updateItem({
        versionId,
        itemId: item.id,
        expectedUpdatedAt: item.updatedAt,
        data,
      }),
      'CONFLICT',
      IMPORT_ERRORS.STALE_ITEM,
    );
  });

  it('"Aprobar e importar" crea productos draft visibles en la lista; los problemas quedan pendientes', async () => {
    const { versionId, items } = await importReady(
      buildCsv([
        ['SKU', 'Name', 'Category', 'Price', 'Certifications'],
        ['NB-IMP-1', 'Imported Task Chair', 'Task chair', '$799', 'ANSI/BIFMA X5.1; LEVEL 2'],
        // Repetido en el archivo: al aprobarse el primero, el segundo ya no es "nuevo".
        ['NB-IMP-1', 'Imported Task Chair', 'Task chair', '$799', ''],
        ['NB-IMP-2', 'No price', 'Storage', '', ''],
        ['NB-IMP-3', 'Sofa', 'Lounge', '$1,000', ''],
      ]),
      'aprobar.csv',
    );
    const ids = items.map((i) => i.id);
    const res = await maker().catalogImport.approve({ versionId, itemIds: ids });
    expect(res.results.map((r) => r.outcome)).toEqual([
      'created',
      'stale',
      'incomplete',
      'category_not_allowed',
    ]);
    expect(res.created).toBe(1);
    const after0 = await maker().catalogImport.get({ versionId });
    // El repetido se recalculó contra el producto recién creado (ahora existe ese SKU).
    expect(after0.items[1]).toMatchObject({ changeKind: 'unchanged', error: 'stale' });
    const list = await maker().catalogAdmin.list({ query: 'NB-IMP-1' });
    expect(list.rows).toHaveLength(1);
    expect(list.rows[0]).toMatchObject({ sku: 'NB-IMP-1', status: 'draft', basePrice: 799 });
    const product = await maker().catalogAdmin.get({ id: res.results[0]?.productId ?? '' });
    expect(product.form.compliance.certifications).toEqual([
      expect.objectContaining({ standard: 'ANSI_BIFMA_X5_1', status: 'pending' }),
      expect.objectContaining({ standard: 'LEVEL_2', status: 'pending' }),
    ]);
    // Aprobar de nuevo no duplica.
    const again = await maker().catalogImport.approve({ versionId, itemIds: [ids[0] ?? ''] });
    expect(again.results[0]?.outcome).toBe('not_pending');
    const after = await maker().catalogImport.get({ versionId });
    expect(after.items.map((i) => [i.status, i.error])).toEqual([
      ['approved', null],
      ['pending', 'stale'],
      ['pending', 'incomplete'],
      ['pending', 'category_not_allowed'],
    ]);
    // Descartar el resto.
    const rej = await maker().catalogImport.reject({ versionId, itemIds: ids });
    expect(rej.rejected).toBe(3);
    const audit = await h.t.db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.targetId, versionId));
    expect(audit.map((a) => a.action).sort()).toEqual(
      [
        AUDIT_ACTIONS.CATALOG_IMPORT_APPROVED,
        AUDIT_ACTIONS.CATALOG_IMPORT_REJECTED,
        AUDIT_ACTIONS.CATALOG_IMPORT_UPLOADED,
      ].sort(),
    );
  });

  it('aprobación masiva de la lista de muestra: 9 de 10 (lounge no habilitado)', async () => {
    const { versionId, items } = await importReady(priceList, 'muestra.xlsx');
    const res = await maker().catalogImport.approve({ versionId, itemIds: items.map((i) => i.id) });
    expect(res.created).toBe(9);
    expect(res.results.find((r) => r.outcome !== 'created')?.outcome).toBe('category_not_allowed');
  });

  it('otro tenant no ve ni decide la importación', async () => {
    const { versionId, items } = await importReady(priceList, 'privado.xlsx');
    const rival = h.caller(h.tokenFor(RIVAL.email));
    await expectTRPCError(
      rival.catalogImport.get({ versionId }),
      'NOT_FOUND',
      IMPORT_ERRORS.NOT_FOUND,
    );
    await expectTRPCError(
      rival.catalogImport.approve({ versionId, itemIds: [items[0]?.id ?? ''] }),
      'NOT_FOUND',
    );
    expect((await rival.catalogImport.list()).some((v) => v.id === versionId)).toBe(false);
    await expectTRPCError(
      h.caller(h.tokenFor(SEED_EMAILS.dealer)).catalogImport.list(),
      'FORBIDDEN',
    );
  });
});
