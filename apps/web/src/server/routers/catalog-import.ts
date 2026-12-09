import { markImportFailed } from '@gocattalog/catalog-import';
import { and, asc, desc, eq, inArray, isNull, ne, schema, sql } from '@gocattalog/db';
import {
  importDecisionInputSchema,
  importItemUpdateInputSchema,
  importVersionIdInputSchema,
  isRetryableFailure,
  proposalToForm,
  type DetectedCertification,
  type ImportOutcome,
  type ImportProposal,
  type ImportWarning,
  type SourceRef,
} from '@gocattalog/domain';
import { TRPCError } from '@trpc/server';

import { AUDIT_ACTIONS, recordAudit } from '../audit';
import {
  assertCategoryAllowed,
  assertOwnedUrls,
  assertSkuFree,
  CATALOG_ERRORS,
  type Db,
} from '../catalog/guards';
import { insertAggregate } from '../catalog/product-aggregate';
import { isUniqueViolation } from '../errors';
import { manufacturerProcedure, router } from '../trpc';

const { catalogVersions: versions, catalogImportItems: items, products, tenants } = schema;

/** Códigos de error de negocio (van en `message`). */
export const IMPORT_ERRORS = {
  NOT_FOUND: 'IMPORT_NOT_FOUND',
  ITEM_NOT_FOUND: 'IMPORT_ITEM_NOT_FOUND',
  NOT_READY: 'IMPORT_NOT_READY',
  NOT_PENDING: 'IMPORT_ITEM_NOT_PENDING',
  STALE_ITEM: 'IMPORT_ITEM_STALE',
  NOT_RETRYABLE: 'IMPORT_NOT_RETRYABLE',
  QUEUE_UNAVAILABLE: 'QUEUE_UNAVAILABLE',
} as const;

/** Una versión que sigue "processing" pasado este tiempo se da por caída (timeout). */
export const IMPORT_TIMEOUT_MS = 15 * 60 * 1000;

const err = (code: TRPCError['code'], message: string) => new TRPCError({ code, message });

/** Marca como fallidas por timeout las importaciones colgadas del tenant (perezoso). */
async function sweepTimeouts(db: Db, tenantId: string, now: Date) {
  const limit = new Date(now.getTime() - IMPORT_TIMEOUT_MS);
  await db
    .update(versions)
    .set({
      status: 'failed',
      failureReason: 'timeout',
      failureDetail: null,
      finishedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(versions.tenantId, tenantId),
        eq(versions.status, 'processing'),
        sql`coalesce(${versions.startedAt}, ${versions.createdAt}) < ${limit.toISOString()}`,
      ),
    );
}

async function loadVersion(db: Db, tenantId: string, versionId: string) {
  const [v] = await db
    .select()
    .from(versions)
    .where(
      and(eq(versions.tenantId, tenantId), eq(versions.id, versionId), isNull(versions.deletedAt)),
    )
    .limit(1);
  if (!v) throw err('NOT_FOUND', IMPORT_ERRORS.NOT_FOUND);
  return v;
}

const versionView = (v: typeof versions.$inferSelect) => ({
  id: v.id,
  status: v.status,
  stage: v.stage,
  progress: v.progress,
  fileName: v.fileName,
  fileKind: v.fileKind,
  fileSizeBytes: v.fileSizeBytes,
  failureReason: v.failureReason,
  retryable: v.status === 'failed' && isRetryableFailure(v.failureReason),
  itemCount: v.itemCount,
  extractor: v.extractor,
  createdAt: v.createdAt.toISOString(),
  finishedAt: v.finishedAt?.toISOString() ?? null,
});

const itemView = (i: typeof items.$inferSelect) => {
  const data = i.data as ImportProposal;
  const check = proposalToForm(data);
  return {
    id: i.id,
    sort: i.sort,
    sourceRef: i.sourceRef as SourceRef,
    sourceExcerpt: i.sourceExcerpt,
    data,
    detectedCertifications: i.detectedCertifications as DetectedCertification[],
    warnings: i.warnings as ImportWarning[],
    status: i.status,
    productId: i.productId,
    error: i.error,
    missing: check.ok ? [] : check.missing,
    invalidFields: check.ok ? [] : check.issues,
    updatedAt: i.updatedAt.toISOString(),
  };
};

/**
 * Recalcula los avisos que dependen de los datos editables (SKU, precio, categoría, moneda).
 * Los demás (origen de la extracción: medidas asumidas, certificaciones ambiguas…) se
 * mantienen como nota.
 */
async function refreshWarnings(
  db: Db,
  ctx: { tenantId: string; versionId: string; itemId: string },
  before: ImportProposal,
  data: ImportProposal,
  previous: ImportWarning[],
): Promise<ImportWarning[]> {
  const w = new Set(previous);
  const toggle = (warning: ImportWarning, on: boolean) => {
    if (on) w.add(warning);
    else w.delete(warning);
  };
  const sku = data.identification.sku;
  toggle('sku_missing', !sku);
  toggle('price_missing', data.commercial.basePrice === null);
  if (data.commercial.basePrice !== before.commercial.basePrice) w.delete('price_range');
  const category = data.identification.officeCategory;
  toggle('category_unmapped', !category);
  if (category !== before.identification.officeCategory) w.delete('category_inferred');
  if (category) {
    const [allowed] = await db
      .select({ code: schema.tenantCategories.categoryCode })
      .from(schema.tenantCategories)
      .where(
        and(
          eq(schema.tenantCategories.tenantId, ctx.tenantId),
          eq(schema.tenantCategories.categoryCode, category),
        ),
      )
      .limit(1);
    toggle('category_not_allowed', !allowed);
  } else {
    w.delete('category_not_allowed');
  }
  const [tenant] = await db
    .select({ currency: tenants.currency })
    .from(tenants)
    .where(eq(tenants.id, ctx.tenantId))
    .limit(1);
  toggle('currency_mismatch', !!tenant && data.commercial.currency !== tenant.currency);
  if (sku) {
    const [existing] = await db
      .select({ id: products.id })
      .from(products)
      .where(
        and(eq(products.tenantId, ctx.tenantId), eq(products.sku, sku), isNull(products.deletedAt)),
      )
      .limit(1);
    toggle('sku_exists', !!existing);
    const [dup] = await db
      .select({ id: items.id })
      .from(items)
      .where(
        and(
          eq(items.tenantId, ctx.tenantId),
          eq(items.versionId, ctx.versionId),
          ne(items.id, ctx.itemId),
          ne(items.status, 'rejected'),
          sql`lower(${items.data} -> 'identification' ->> 'sku') = lower(${sku})`,
        ),
      )
      .limit(1);
    toggle('sku_duplicate_in_file', !!dup);
  } else {
    w.delete('sku_exists');
    w.delete('sku_duplicate_in_file');
  }
  return [...w];
}

/** Error de escritura → resultado del ítem (lo demás se relanza). */
function outcomeOf(error: unknown): ImportOutcome | null {
  if (error instanceof TRPCError) {
    if (error.message === CATALOG_ERRORS.SKU_EXISTS) return 'sku_exists';
    if (error.message === CATALOG_ERRORS.CATEGORY_NOT_ALLOWED) return 'category_not_allowed';
    if (error.message === CATALOG_ERRORS.FOREIGN_ASSET_URL) return 'foreign_url';
  }
  if (isUniqueViolation(error)) return 'sku_exists';
  return null;
}

export const catalogImportRouter = router({
  /** Historial de importaciones del tenant (más recientes primero). */
  list: manufacturerProcedure.query(async ({ ctx }) => {
    const { db } = ctx.services;
    await sweepTimeouts(db, ctx.tenantId, ctx.services.now());
    const count = (status: 'pending' | 'approved' | 'rejected') =>
      sql<number>`(select count(*)::int from ${items} i where i.version_id = ${versions.id}
        and i.tenant_id = ${versions.tenantId} and i.status = ${status})`;
    const rows = await db
      .select({
        version: versions,
        pending: count('pending'),
        approved: count('approved'),
        rejected: count('rejected'),
      })
      .from(versions)
      .where(and(eq(versions.tenantId, ctx.tenantId), isNull(versions.deletedAt)))
      .orderBy(desc(versions.createdAt))
      .limit(50);
    return rows.map((r) => ({
      ...versionView(r.version),
      counts: { pending: r.pending, approved: r.approved, rejected: r.rejected },
    }));
  }),

  /** Estado y progreso (para el sondeo mientras se procesa). */
  progress: manufacturerProcedure
    .input(importVersionIdInputSchema)
    .query(async ({ ctx, input }) => {
      await sweepTimeouts(ctx.services.db, ctx.tenantId, ctx.services.now());
      return versionView(await loadVersion(ctx.services.db, ctx.tenantId, input.versionId));
    }),

  /** Bandeja de propuestas de una versión. */
  get: manufacturerProcedure.input(importVersionIdInputSchema).query(async ({ ctx, input }) => {
    const { db } = ctx.services;
    await sweepTimeouts(db, ctx.tenantId, ctx.services.now());
    const version = await loadVersion(db, ctx.tenantId, input.versionId);
    const rows =
      version.status === 'ready'
        ? await db
            .select()
            .from(items)
            .where(and(eq(items.tenantId, ctx.tenantId), eq(items.versionId, version.id)))
            .orderBy(asc(items.sort))
        : [];
    return { version: versionView(version), items: rows.map(itemView) };
  }),

  /** Edición en línea de una propuesta pendiente (concurrencia optimista por updatedAt). */
  updateItem: manufacturerProcedure
    .input(importItemUpdateInputSchema)
    .mutation(async ({ ctx, input }) => {
      const now = ctx.services.now();
      return ctx.services.db.transaction(async (tx) => {
        const [item] = await tx
          .select()
          .from(items)
          .where(
            and(
              eq(items.tenantId, ctx.tenantId),
              eq(items.versionId, input.versionId),
              eq(items.id, input.itemId),
            ),
          )
          .for('update')
          .limit(1);
        if (!item) throw err('NOT_FOUND', IMPORT_ERRORS.ITEM_NOT_FOUND);
        if (item.status !== 'pending') throw err('CONFLICT', IMPORT_ERRORS.NOT_PENDING);
        if (item.updatedAt.getTime() !== new Date(input.expectedUpdatedAt).getTime()) {
          throw err('CONFLICT', IMPORT_ERRORS.STALE_ITEM);
        }
        const warnings = await refreshWarnings(
          tx,
          { tenantId: ctx.tenantId, versionId: input.versionId, itemId: item.id },
          item.data as ImportProposal,
          input.data,
          item.warnings as ImportWarning[],
        );
        const [updated] = await tx
          .update(items)
          .set({ data: input.data, warnings, error: null, updatedAt: now })
          .where(eq(items.id, item.id))
          .returning();
        if (!updated) throw err('NOT_FOUND', IMPORT_ERRORS.ITEM_NOT_FOUND);
        return itemView(updated);
      });
    }),

  /**
   * "Aprobar e importar": cada ítem en su propia transacción → producto en `draft`. Los que
   * no se pueden crear quedan pendientes con el motivo (no bloquean al resto).
   */
  approve: manufacturerProcedure
    .input(importDecisionInputSchema)
    .mutation(async ({ ctx, input }) => {
      const { db } = ctx.services;
      const version = await loadVersion(db, ctx.tenantId, input.versionId);
      if (version.status !== 'ready') throw err('BAD_REQUEST', IMPORT_ERRORS.NOT_READY);
      const rows = await db
        .select()
        .from(items)
        .where(
          and(
            eq(items.tenantId, ctx.tenantId),
            eq(items.versionId, version.id),
            inArray(items.id, input.itemIds),
          ),
        )
        .orderBy(asc(items.sort));
      const results: { itemId: string; outcome: ImportOutcome; productId?: string }[] = [];
      for (const id of input.itemIds) {
        if (!rows.some((r) => r.id === id)) results.push({ itemId: id, outcome: 'not_pending' });
      }
      for (const item of rows) {
        if (item.status !== 'pending') {
          results.push({ itemId: item.id, outcome: 'not_pending' });
          continue;
        }
        const check = proposalToForm(item.data as ImportProposal);
        if (!check.ok) {
          const outcome: ImportOutcome = check.missing.length > 0 ? 'incomplete' : 'invalid';
          await db.update(items).set({ error: outcome }).where(eq(items.id, item.id));
          results.push({ itemId: item.id, outcome });
          continue;
        }
        const form = check.form;
        const now = ctx.services.now();
        try {
          const productId = await db.transaction(async (tx) => {
            assertOwnedUrls(ctx.services, ctx.tenantId, form);
            await assertCategoryAllowed(tx, ctx.tenantId, form.identification.officeCategory);
            await assertSkuFree(tx, ctx.tenantId, form.identification.sku);
            const pid = await insertAggregate(tx, ctx.tenantId, form, now);
            const [done] = await tx
              .update(items)
              .set({
                status: 'approved',
                productId: pid,
                error: null,
                decidedAt: now,
                decidedBy: ctx.user.id,
                updatedAt: now,
              })
              .where(and(eq(items.id, item.id), eq(items.status, 'pending')))
              .returning({ id: items.id });
            // Otro request lo decidió entre la lectura y ahora: se deshace la creación.
            if (!done) throw err('CONFLICT', IMPORT_ERRORS.NOT_PENDING);
            return pid;
          });
          results.push({ itemId: item.id, outcome: 'created', productId });
        } catch (error) {
          if (error instanceof TRPCError && error.message === IMPORT_ERRORS.NOT_PENDING) {
            results.push({ itemId: item.id, outcome: 'not_pending' });
            continue;
          }
          const outcome = outcomeOf(error);
          if (!outcome) throw error;
          await db.update(items).set({ error: outcome }).where(eq(items.id, item.id));
          results.push({ itemId: item.id, outcome });
        }
      }
      const created = results.filter((r) => r.outcome === 'created');
      if (created.length > 0) {
        await recordAudit(db, {
          action: AUDIT_ACTIONS.CATALOG_IMPORT_APPROVED,
          actorId: ctx.user.id,
          tenantId: ctx.tenantId,
          targetType: 'catalog_version',
          targetId: version.id,
          metadata: { created: created.length, requested: input.itemIds.length },
        });
      }
      return { results, created: created.length };
    }),

  /** Descarta propuestas pendientes. */
  reject: manufacturerProcedure
    .input(importDecisionInputSchema)
    .mutation(async ({ ctx, input }) => {
      const { db } = ctx.services;
      const version = await loadVersion(db, ctx.tenantId, input.versionId);
      const now = ctx.services.now();
      const done = await db
        .update(items)
        .set({ status: 'rejected', decidedAt: now, decidedBy: ctx.user.id, updatedAt: now })
        .where(
          and(
            eq(items.tenantId, ctx.tenantId),
            eq(items.versionId, version.id),
            inArray(items.id, input.itemIds),
            eq(items.status, 'pending'),
          ),
        )
        .returning({ id: items.id });
      if (done.length > 0) {
        await recordAudit(db, {
          action: AUDIT_ACTIONS.CATALOG_IMPORT_REJECTED,
          actorId: ctx.user.id,
          tenantId: ctx.tenantId,
          targetType: 'catalog_version',
          targetId: version.id,
          metadata: { rejected: done.length },
        });
      }
      return { rejected: done.length };
    }),

  /** Reintenta una importación que falló por algo ajeno al archivo (IA, cola, timeout). */
  retry: manufacturerProcedure
    .input(importVersionIdInputSchema)
    .mutation(async ({ ctx, input }) => {
      const { db } = ctx.services;
      const version = await loadVersion(db, ctx.tenantId, input.versionId);
      if (version.status !== 'failed' || !isRetryableFailure(version.failureReason)) {
        throw err('BAD_REQUEST', IMPORT_ERRORS.NOT_RETRYABLE);
      }
      const now = ctx.services.now();
      const [reset] = await db
        .update(versions)
        .set({
          status: 'processing',
          stage: 'queued',
          progress: 0,
          failureReason: null,
          failureDetail: null,
          startedAt: null,
          finishedAt: null,
          updatedAt: now,
        })
        .where(and(eq(versions.id, version.id), eq(versions.status, 'failed')))
        .returning({ id: versions.id });
      if (!reset) throw err('CONFLICT', IMPORT_ERRORS.NOT_RETRYABLE);
      await recordAudit(db, {
        action: AUDIT_ACTIONS.CATALOG_IMPORT_RETRIED,
        actorId: ctx.user.id,
        tenantId: ctx.tenantId,
        targetType: 'catalog_version',
        targetId: version.id,
        metadata: { previousReason: version.failureReason },
      });
      const job = { tenantId: ctx.tenantId, versionId: version.id };
      try {
        await ctx.services.imports.dispatch({ ...job, retry: version.attempts });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        await markImportFailed(db, job, 'queue_unavailable', detail, now);
        throw err('SERVICE_UNAVAILABLE', IMPORT_ERRORS.QUEUE_UNAVAILABLE);
      }
      return { versionId: version.id };
    }),
});
