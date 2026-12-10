import type { ExtractionBackend, Logger } from '@gocattalog/ai-provider';
import { and, eq, isNull, schema, sql, type AppDatabase } from '@gocattalog/db';
import {
  CURRENCY_CODES,
  IMPORT_LIMITS,
  type ImportFailureReason,
  type ImportFileKind,
  type ImportStage,
  type ImportWarning,
} from '@gocattalog/domain';

import {
  diffProposal,
  discontinuedCandidates,
  discontinuedDiff,
  isMassDiscontinue,
  snapshotToProposal,
} from './diff/compare';
import { loadActiveSnapshots, loadSnapshotsBySku, openQuoteCounts } from './diff/load';

import type { ExtractedItem } from './extracted';
import { ImportFailure, isImportFailure } from './failure';
import { rawToProposal } from './normalize/to-proposal';
import { readPdfPages } from './pdf/read-pdf';
import { extractTabular } from './tabular/extract';
import { readCsv } from './tabular/read-csv';
import { readXlsx } from './tabular/read-xlsx';

export interface ImportDeps {
  db: AppDatabase;
  /** Bytes del archivo subido (null = ya no existe). */
  readSource(url: string): Promise<Uint8Array | null>;
  extractor: ExtractionBackend;
  logger: Logger;
  now(): Date;
  limits?: Partial<Record<'maxRows' | 'maxItems' | 'maxPdfPages', number>>;
}

export interface CatalogImportJob {
  tenantId: string;
  versionId: string;
}

const versions = schema.catalogVersions;
const items = schema.catalogImportItems;

type Currency = (typeof CURRENCY_CODES)[number];
const asCurrency = (v: string): Currency =>
  (CURRENCY_CODES as readonly string[]).includes(v) ? (v as Currency) : 'USD';

async function setProgress(
  deps: ImportDeps,
  job: CatalogImportJob,
  stage: ImportStage,
  progress: number,
) {
  await deps.db
    .update(versions)
    .set({ stage, progress, updatedAt: deps.now() })
    .where(
      and(
        eq(versions.tenantId, job.tenantId),
        eq(versions.id, job.versionId),
        eq(versions.status, 'processing'),
      ),
    );
}

/** Marca la versión como fallida (solo si sigue en proceso). */
export async function markImportFailed(
  db: AppDatabase,
  job: CatalogImportJob,
  reason: ImportFailureReason,
  detail?: string,
  now: Date = new Date(),
): Promise<void> {
  await db
    .update(versions)
    .set({
      status: 'failed',
      failureReason: reason,
      failureDetail: detail ? detail.slice(0, 500) : null,
      finishedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(versions.tenantId, job.tenantId),
        eq(versions.id, job.versionId),
        eq(versions.status, 'processing'),
      ),
    );
}

async function extractItems(
  deps: ImportDeps,
  job: CatalogImportJob,
  kind: ImportFileKind,
  bytes: Uint8Array,
  hints: { categories: string[]; currency: string },
): Promise<{ items: ExtractedItem[]; costUsd: number; pages: Map<number, string> }> {
  const maxRows = deps.limits?.maxRows ?? IMPORT_LIMITS.maxRows;
  if (kind === 'xlsx') {
    return { items: extractTabular(await readXlsx(bytes, maxRows)), costUsd: 0, pages: new Map() };
  }
  if (kind === 'csv') {
    return { items: extractTabular(readCsv(bytes, maxRows)), costUsd: 0, pages: new Map() };
  }
  const pages = await readPdfPages(bytes, {
    maxPages: deps.limits?.maxPdfPages ?? IMPORT_LIMITS.maxPdfPages,
  });
  await setProgress(deps, job, 'extracting', 25);
  const result = await deps.extractor.extractCatalog({ pages, hints });
  return {
    items: result.value.map((raw) => ({
      sourceRef: { kind: 'pdf', page: raw.page },
      excerpt: raw.excerpt,
      raw,
    })),
    costUsd: result.costUsd,
    pages: new Map(pages.map((p) => [p.page, p.text])),
  };
}

/**
 * Procesa una versión de catálogo: lee el archivo, extrae, normaliza y guarda la bandeja de
 * propuestas. Idempotente: solo actúa si la versión sigue "processing", y la escritura final
 * reemplaza los ítems en una transacción (un reintento no duplica nada).
 * - Problemas del archivo (ImportFailure) → failed con motivo, sin reintentos.
 * - Errores transitorios (red, proveedor de IA…) → se relanzan para que la cola reintente.
 */
export async function runCatalogImport(
  deps: ImportDeps,
  job: CatalogImportJob,
): Promise<'ready' | 'failed' | 'skipped'> {
  const [version] = await deps.db
    .select()
    .from(versions)
    .where(
      and(
        eq(versions.tenantId, job.tenantId),
        eq(versions.id, job.versionId),
        isNull(versions.deletedAt),
      ),
    )
    .limit(1);
  if (version?.status !== 'processing') return 'skipped';
  const started = deps.now();
  await deps.db
    .update(versions)
    .set({
      stage: 'reading',
      progress: 5,
      startedAt: started,
      attempts: sql`${versions.attempts} + 1`,
      updatedAt: started,
    })
    .where(eq(versions.id, job.versionId));

  try {
    const bytes = await deps.readSource(version.sourceFileUrl);
    if (!bytes) throw new ImportFailure('file_missing', 'El archivo subido ya no existe');
    const kind = version.fileKind as ImportFileKind | null;
    if (!kind) throw new ImportFailure('corrupt_file', 'Tipo de archivo desconocido');

    const [tenant] = await deps.db
      .select({ currency: schema.tenants.currency })
      .from(schema.tenants)
      .where(eq(schema.tenants.id, job.tenantId))
      .limit(1);
    const currency = asCurrency(tenant?.currency ?? 'USD');
    const allowed = await deps.db
      .select({ code: schema.tenantCategories.categoryCode })
      .from(schema.tenantCategories)
      .where(eq(schema.tenantCategories.tenantId, job.tenantId));
    const allowedCategories = new Set(allowed.map((a) => a.code));

    const extracted = await extractItems(deps, job, kind, bytes, {
      categories: [...allowedCategories],
      currency,
    });
    if (extracted.items.length === 0) {
      throw new ImportFailure('no_products', 'No se encontró ningún producto en el archivo');
    }
    await setProgress(deps, job, 'saving', 90);

    const maxItems = deps.limits?.maxItems ?? IMPORT_LIMITS.maxItems;
    // Un archivo recortado no es el catálogo completo: no se detectan descontinuados.
    const truncated = extracted.items.length > maxItems;
    const scope = version.scope === 'full' && !truncated ? 'full' : 'partial';
    const proposals = extracted.items.slice(0, maxItems).map((item) => {
      const p = rawToProposal(
        item.raw,
        { currency, allowedCategories },
        { imageUrl: item.imageUrl ?? null },
      );
      const warnings = new Set<ImportWarning>(p.warnings);
      // Un LLM podría "ver" un SKU que no está en la página: se marca para revisarlo.
      if (kind === 'pdf' && item.raw.sku && item.sourceRef.kind === 'pdf') {
        const page = extracted.pages.get(item.sourceRef.page) ?? '';
        if (!page.includes(item.raw.sku)) warnings.add('not_found_in_source');
      }
      return { item, ...p, warnings };
    });

    // SKU repetido en el archivo.
    const seen = new Map<string, number>();
    for (const p of proposals) {
      const sku = p.data.identification.sku?.toLowerCase();
      if (sku) seen.set(sku, (seen.get(sku) ?? 0) + 1);
    }
    for (const p of proposals) {
      const sku = p.data.identification.sku?.toLowerCase();
      if (sku && (seen.get(sku) ?? 0) > 1) p.warnings.add('sku_duplicate_in_file');
    }

    // Prompt 09: diferencia contra el catálogo vigente (por SKU). Solo lectura: nada se aplica.
    const bases = await loadSnapshotsBySku(deps.db, job.tenantId, [...seen.keys()]);
    const rows = proposals.map((p) => {
      const sku = p.data.identification.sku?.toLowerCase();
      const base = sku ? (bases.get(sku) ?? null) : null;
      const diff = diffProposal({ proposal: p.data, present: new Set(p.present), base });
      return {
        sourceRef: p.item.sourceRef,
        excerpt: p.item.excerpt,
        data: p.data,
        detected: p.detected,
        warnings: [...p.warnings],
        present: p.present,
        base,
        ...diff,
      };
    });
    if (scope === 'full') {
      const active = await loadActiveSnapshots(deps.db, job.tenantId);
      const gone = discontinuedCandidates(active, new Set(seen.keys()));
      const quotes = await openQuoteCounts(
        deps.db,
        job.tenantId,
        gone.map((g) => g.id),
      );
      const mass = isMassDiscontinue(gone.length, active.length)
        ? { discontinued: gone.length, active: active.length }
        : null;
      for (const base of gone) {
        rows.push({
          sourceRef: { kind: 'absent' },
          excerpt: null,
          data: snapshotToProposal(base),
          detected: [],
          warnings: [],
          present: [],
          base: base,
          ...discontinuedDiff(base, { openQuotes: quotes.get(base.id) ?? 0, mass }),
        });
      }
    }

    const finished = deps.now();
    await deps.db.transaction(async (tx) => {
      await tx
        .delete(items)
        .where(and(eq(items.tenantId, job.tenantId), eq(items.versionId, job.versionId)));
      for (let i = 0; i < rows.length; i += 200) {
        await tx.insert(items).values(
          rows.slice(i, i + 200).map((r, j) => ({
            tenantId: job.tenantId,
            versionId: job.versionId,
            sort: i + j,
            sourceRef: r.sourceRef,
            sourceExcerpt: r.excerpt,
            data: r.data,
            detectedCertifications: r.detected,
            warnings: r.warnings,
            changeKind: r.kind,
            productId: r.base?.id ?? null,
            changes: r.changes,
            anomalies: r.anomalies,
            presentFields: r.present,
            baseSnapshot: r.base,
            baseProductUpdatedAt: r.base ? new Date(r.base.updatedAt) : null,
          })),
        );
      }
      await tx
        .update(versions)
        .set({
          status: 'ready',
          stage: 'done',
          progress: 100,
          scope,
          itemCount: proposals.length,
          extractor: kind === 'pdf' ? deps.extractor.name : `tabular:${kind}`,
          extractionCostUsd: extracted.costUsd.toFixed(4),
          finishedAt: finished,
          updatedAt: finished,
        })
        .where(and(eq(versions.id, job.versionId), eq(versions.status, 'processing')));
    });
    deps.logger.log('info', 'catalog_import.ready', {
      tenantId: job.tenantId,
      versionId: job.versionId,
      items: proposals.length,
      kind,
      scope,
    });
    return 'ready';
  } catch (error) {
    if (!isImportFailure(error)) throw error;
    await markImportFailed(deps.db, job, error.reason, error.message, deps.now());
    deps.logger.log('warn', 'catalog_import.failed', {
      tenantId: job.tenantId,
      versionId: job.versionId,
      reason: error.reason,
    });
    return 'failed';
  }
}
