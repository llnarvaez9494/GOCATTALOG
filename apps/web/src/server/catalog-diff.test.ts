import {
  buildXlsx,
  bulkChangesSheets,
  catalogV2Sheets,
  seedCatalogSheets,
  type Cell,
} from '@gocattalog/catalog-import/testing';
import { and, eq, isNull, schema } from '@gocattalog/db';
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

/**
 * Prompt 09: actualización de catálogo con diferencias. Base de datos propia (estos tests
 * modifican productos del seed).
 */

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h.close();
});

const maker = () => h.caller(h.tokenFor(SEED_EMAILS.manufacturer));

async function upload(bytes: Uint8Array, name: string, scope?: string) {
  const body = new FormData();
  body.append('file', new Blob([new Uint8Array(bytes)]), name);
  if (scope !== undefined) body.append('scope', scope);
  const res = await handleCatalogImportUpload(
    h.services,
    new Request('http://localhost/api/uploads/catalog-import', {
      method: 'POST',
      body,
      headers: { authorization: `Bearer ${h.tokenFor(SEED_EMAILS.manufacturer)}` },
    }),
  );
  await h.services.imports.idle();
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function importSheets(sheets: { name: string; rows: Cell[][] }[], scope = 'full') {
  const res = await upload(await buildXlsx(sheets), 'catalogo.xlsx', scope);
  expect(res.status).toBe(202);
  const versionId = res.body.versionId as string;
  return { versionId, ...(await maker().catalogImport.get({ versionId })) };
}

const product = async (sku: string) => {
  const [p] = await h.t.db
    .select()
    .from(schema.products)
    .where(and(eq(schema.products.sku, sku), isNull(schema.products.deletedAt)));
  if (!p) throw new Error(`sin producto ${sku}`);
  const certs = await h.t.db
    .select()
    .from(schema.productCertifications)
    .where(eq(schema.productCertifications.productId, p.id));
  return { ...p, certs: certs.map((c) => [c.standard, c.status, c.documentUrl]).sort() };
};
const catalogState = async () =>
  Promise.all(
    ['NB-TS-100', 'NB-EX-200', 'NB-GS-300', 'NB-ST-700'].map(async (sku) => {
      const p = await product(sku);
      return [p.sku, p.name, p.basePrice, p.leadTimeWeeks, p.status, p.certs];
    }),
  );

const skuOf = (i: { data: { identification: { sku: string | null } } }) =>
  i.data.identification.sku;

describe('actualización de catálogo (Prompt 09)', () => {
  it('subir la misma versión dos veces → "0 cambios" las dos veces', async () => {
    for (let n = 0; n < 2; n++) {
      const { summary, version } = await importSheets(seedCatalogSheets());
      expect(version.scope).toBe('full');
      expect(summary).toMatchObject({
        new: 0,
        modified: 0,
        discontinued: 0,
        unchanged: 8,
        changes: 0,
        pendingActionable: 0,
      });
    }
  });

  it('PDF/archivo sin alcance → parcial (no propone descontinuados); alcance inválido → 400', async () => {
    const partial = await importSheets(catalogV2Sheets(), 'partial');
    expect(partial.summary.discontinued).toBe(0);
    const res = await upload(await buildXlsx(catalogV2Sheets()), 'x.xlsx', 'everything');
    expect(res).toMatchObject({ status: 400, body: { error: 'INVALID_SCOPE' } });
    const none = await upload(await buildXlsx(catalogV2Sheets()), 'x.xlsx');
    const v = await maker().catalogImport.get({ versionId: none.body.versionId as string });
    expect(v.version.scope).toBe('partial');
  });

  it('v2: resumen, anomalías, aprobación con confirmación de críticos, auditoría y deshacer', async () => {
    const before = await catalogState();
    const { versionId, summary, items } = await importSheets(catalogV2Sheets());
    expect(summary).toMatchObject({ new: 1, modified: 3, discontinued: 1, unchanged: 4 });
    expect(summary).toMatchObject({ changes: 5, critical: 1, pendingActionable: 5 });
    const by = (sku: string) => items.find((i) => skuOf(i) === sku);

    // $395 → $3,950: "revisar con cuidado".
    expect(by('NB-GS-300')?.changes).toEqual([
      { field: 'base_price', before: '395.00', after: '3950.00' },
    ]);
    expect(by('NB-GS-300')?.anomalies).toMatchObject([
      { rule: 'price_jump', severity: 'warning', detail: { ratio: 10 } },
    ]);
    // Desaparece BIFMA: crítico.
    expect(by('NB-TS-100')?.anomalies).toMatchObject([
      {
        rule: 'certification_removed',
        severity: 'critical',
        detail: { standard: 'ANSI_BIFMA_X5_1' },
      },
    ]);
    expect(by('NB-ST-700')).toMatchObject({
      changeKind: 'discontinued',
      sourceRef: { kind: 'absent' },
    });

    // Nada se aplicó todavía.
    expect(await catalogState()).toEqual(before);

    // Sin confirmar, el crítico no se aplica.
    const ts = by('NB-TS-100')?.id ?? '';
    const noAck = await maker().catalogImport.approve({ versionId, itemIds: [ts] });
    expect(noAck.results[0]?.outcome).toBe('needs_ack');
    expect((await product('NB-TS-100')).certs).toContainEqual([
      'ANSI_BIFMA_X5_1',
      'certified',
      expect.any(String),
    ]);

    // Aprobar todo el lote, confirmando los críticos.
    const actionable = items.filter((i) => i.changeKind !== 'unchanged').map((i) => i.id);
    const res = await maker().catalogImport.approve({
      versionId,
      itemIds: actionable,
      acknowledgeCritical: true,
    });
    expect(res).toMatchObject({ created: 1, updated: 3, discontinued: 1, needsAck: 0, stale: 0 });
    expect((await product('NB-GS-300')).basePrice).toBe('3950.00');
    expect((await product('NB-TS-100')).certs.map((c) => c[0])).toEqual([
      'GREENGUARD_GOLD',
      'LEVEL_2',
    ]);
    expect(await product('NB-EX-200')).toMatchObject({
      name: 'Summit Executive Chair II',
      leadTimeWeeks: 8,
    });
    expect((await product('NB-ST-700')).status).toBe('discontinued');
    expect((await product('NB-TS-110')).status).toBe('draft');

    // Historial por campo y auditoría (quién aprobó y cuándo).
    const ledger = await h.t.db
      .select()
      .from(schema.catalogChanges)
      .where(eq(schema.catalogChanges.versionId, versionId));
    expect(ledger.map((l) => l.field).sort()).toEqual(
      ['base_price', 'certifications', 'lead_time_weeks', 'name', 'status'].sort(),
    );
    const [audit] = await h.t.db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.targetId, versionId),
          eq(schema.auditLog.action, AUDIT_ACTIONS.CATALOG_IMPORT_APPROVED),
        ),
      );
    expect(audit?.actorId).toBeTruthy();
    expect(audit?.createdAt).toBeInstanceOf(Date);
    expect(audit?.metadataJson).toMatchObject({ created: 1, updated: 3, discontinued: 1 });

    // Re-subir v2 ya aplicada → 0 cambios.
    const again = await importSheets(catalogV2Sheets());
    expect(again.summary.changes).toBe(0);

    // Deshacer esta actualización: todo vuelve a como estaba.
    const view = await maker().catalogImport.get({ versionId });
    expect(view.version.canRollback).toBe(true);
    const undo = await maker().catalogImport.rollback({ versionId });
    expect(undo).toEqual({ reverted: 5, skipped: [] });
    expect(await catalogState()).toEqual(before);
    const created = await h.t.db
      .select({ deletedAt: schema.products.deletedAt })
      .from(schema.products)
      .where(eq(schema.products.sku, 'NB-TS-110'));
    expect(created[0]?.deletedAt).not.toBeNull();
    const reverted = await maker().catalogImport.get({ versionId });
    expect(reverted.summary).toMatchObject({ applied: 0, reverted: 5 });
    expect(reverted.version.canRollback).toBe(false);
    await expectTRPCError(
      maker().catalogImport.rollback({ versionId }),
      'BAD_REQUEST',
      IMPORT_ERRORS.NOTHING_TO_ROLLBACK,
    );
    await expectTRPCError(
      maker().catalogImport.approve({ versionId, itemIds: [ts] }),
      'CONFLICT',
      IMPORT_ERRORS.ROLLED_BACK,
    );
    const rolled = await h.t.db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.targetId, versionId),
          eq(schema.auditLog.action, AUDIT_ACTIONS.CATALOG_IMPORT_ROLLED_BACK),
        ),
      );
    expect(rolled).toHaveLength(1);
  });

  it('un producto editado después de importar → "stale": se recalcula antes de aplicar', async () => {
    const { versionId, items } = await importSheets(catalogV2Sheets(), 'partial');
    const gs = items.find((i) => skuOf(i) === 'NB-GS-300');
    await h.t.db
      .update(schema.products)
      .set({ basePrice: '400.00', updatedAt: new Date() })
      .where(eq(schema.products.sku, 'NB-GS-300'));
    const res = await maker().catalogImport.approve({ versionId, itemIds: [gs?.id ?? ''] });
    expect(res.results[0]?.outcome).toBe('stale');
    const view = await maker().catalogImport.get({ versionId });
    const refreshed = view.items.find((i) => i.id === gs?.id);
    expect(refreshed?.changes).toEqual([
      { field: 'base_price', before: '400.00', after: '3950.00' },
    ]);
    const ok = await maker().catalogImport.approve({ versionId, itemIds: [gs?.id ?? ''] });
    expect(ok.results[0]?.outcome).toBe('updated');

    // Deshacer no pisa trabajo posterior: si alguien vuelve a cambiar el producto, se salta.
    await h.t.db
      .update(schema.products)
      .set({ basePrice: '410.00', updatedAt: new Date() })
      .where(eq(schema.products.sku, 'NB-GS-300'));
    const undo = await maker().catalogImport.rollback({ versionId });
    expect(undo.reverted).toBe(0);
    expect(undo.skipped).toEqual([{ itemId: gs?.id, sku: 'NB-GS-300', reason: 'changed_since' }]);
    expect((await product('NB-GS-300')).basePrice).toBe('410.00');
  });

  it('edición en línea recalcula la diferencia; un descontinuado no se edita', async () => {
    const { versionId, items } = await importSheets(catalogV2Sheets());
    const ts = items.find((i) => skuOf(i) === 'NB-TS-100');
    const tsFresh = await product('NB-TS-100');
    // Si el producto vigente ya no tiene BIFMA (lo quitó otra prueba), se lo devolvemos.
    expect(tsFresh).toBeTruthy();
    const data = structuredClone(ts?.data);
    if (!ts || !data) throw new Error('sin ítem');
    data.compliance.certifications = [
      ...data.compliance.certifications,
      { standard: 'ANSI_BIFMA_X5_1', status: 'pending', documentUrl: null },
    ];
    const edited = await maker().catalogImport.updateItem({
      versionId,
      itemId: ts.id,
      expectedUpdatedAt: ts.updatedAt,
      data,
    });
    expect(edited).toMatchObject({ changeKind: 'unchanged', anomalies: [] });

    const gone = items.find((i) => i.changeKind === 'discontinued');
    if (!gone) throw new Error('sin descontinuado');
    await expectTRPCError(
      maker().catalogImport.updateItem({
        versionId,
        itemId: gone.id,
        expectedUpdatedAt: gone.updatedAt,
        data: gone.data,
      }),
      'BAD_REQUEST',
      IMPORT_ERRORS.NOT_EDITABLE,
    );
  });

  it('aprobar 20 cambios en lote: conteo correcto', async () => {
    const { versionId, summary, items } = await importSheets(bulkChangesSheets());
    const pending = items.filter((i) => i.changeKind !== 'unchanged' && i.status === 'pending');
    expect(pending).toHaveLength(summary.pendingActionable);
    expect(summary.new).toBe(12);
    expect(summary.new + summary.modified).toBe(20);
    expect(summary.critical).toBe(0);
    const res = await maker().catalogImport.approve({
      versionId,
      itemIds: pending.map((i) => i.id),
    });
    expect(res.created + res.updated).toBe(20);
    expect(res).toMatchObject({ created: 12, updated: summary.modified, stale: 0, needsAck: 0 });
    const after = await maker().catalogImport.get({ versionId });
    expect(after.summary).toMatchObject({ pendingActionable: 0, applied: 20 });
    const [audit] = await h.t.db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.targetId, versionId),
          eq(schema.auditLog.action, AUDIT_ACTIONS.CATALOG_IMPORT_APPROVED),
        ),
      );
    expect(audit?.metadataJson).toMatchObject({ created: 12, updated: summary.modified });
  });

  it('otro tenant no ve, no aprueba ni deshace', async () => {
    const { versionId, items } = await importSheets(catalogV2Sheets(), 'partial');
    const rival = h.caller(h.tokenFor(RIVAL.email));
    await expectTRPCError(
      rival.catalogImport.get({ versionId }),
      'NOT_FOUND',
      IMPORT_ERRORS.NOT_FOUND,
    );
    await expectTRPCError(
      rival.catalogImport.approve({ versionId, itemIds: [items[0]?.id ?? ''] }),
      'NOT_FOUND',
      IMPORT_ERRORS.NOT_FOUND,
    );
    await expectTRPCError(
      rival.catalogImport.rollback({ versionId }),
      'NOT_FOUND',
      IMPORT_ERRORS.NOT_FOUND,
    );
  });
});
