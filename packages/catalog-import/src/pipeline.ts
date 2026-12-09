import type { ExtractionBackend, Logger } from '@gocattalog/ai-provider';
import { and, eq, inArray, isNull, schema, sql, type AppDatabase } from '@gocattalog/db';
import {
  CURRENCY_CODES,
  IMPORT_LIMITS,
  type ImportFailureReason,
  type ImportFileKind,
  type ImportStage,
  type ImportWarning,
} from '@gocattalog/domain';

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
  limits?: Partial<Pick<typeof IMPORT_LIMITS, 'maxRows' | 'maxItems' | 'maxPdfPages'>>;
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

    // SKU repetido en el archivo o ya existente en el catálogo del tenant.
    const seen = new Map<string, number>();
    for (const p of proposals) {
      const sku = p.data.identification.sku;
      if (sku) seen.set(sku.toLowerCase(), (seen.get(sku.toLowerCase()) ?? 0) + 1);
    }
    const skus = [
      ...new Set(proposals.map((p) => p.data.identification.sku).filter((s): s is string => !!s)),
    ];
    const existing = new Set<string>();
    for (let i = 0; i < skus.length; i += 500) {
      const rows = await deps.db
        .select({ sku: schema.products.sku })
        .from(schema.products)
        .where(
          and(
            eq(schema.products.tenantId, job.tenantId),
            inArray(schema.products.sku, skus.slice(i, i + 500)),
            isNull(schema.products.deletedAt),
          ),
        );
      for (const r of rows) existing.add(r.sku.toLowerCase());
    }
    for (const p of proposals) {
      const sku = p.data.identification.sku?.toLowerCase();
      if (!sku) continue;
      if ((seen.get(sku) ?? 0) > 1) p.warnings.add('sku_duplicate_in_file');
      if (existing.has(sku)) p.warnings.add('sku_exists');
    }

    const finished = deps.now();
    await deps.db.transaction(async (tx) => {
      await tx
        .delete(items)
        .where(and(eq(items.tenantId, job.tenantId), eq(items.versionId, job.versionId)));
      for (let i = 0; i < proposals.length; i += 200) {
        await tx.insert(items).values(
          proposals.slice(i, i + 200).map((p, j) => ({
            tenantId: job.tenantId,
            versionId: job.versionId,
            sort: i + j,
            sourceRef: p.item.sourceRef,
            sourceExcerpt: p.item.excerpt,
            data: p.data,
            detectedCertifications: p.detected,
            warnings: [...p.warnings],
          })),
        );
      }
      await tx
        .update(versions)
        .set({
          status: 'ready',
          stage: 'done',
          progress: 100,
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
