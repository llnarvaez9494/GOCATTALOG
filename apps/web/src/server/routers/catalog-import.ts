import { markImportFailed, summarize } from '@gocattalog/catalog-import';
import { and, asc, desc, eq, inArray, isNull, ne, schema, sql } from '@gocattalog/db';
import {
  importApproveInputSchema,
  importDecisionInputSchema,
  importItemUpdateInputSchema,
  importVersionIdInputSchema,
  isRetryableFailure,
  proposalToForm,
  type Anomaly,
  type DetectedCertification,
  type DiffField,
  type FieldChange,
  type ImportOutcome,
  type ImportProposal,
  type ImportWarning,
  type ProductSnapshot,
  type SourceRef,
} from '@gocattalog/domain';
import { TRPCError } from '@trpc/server';

import { AUDIT_ACTIONS, recordAudit } from '../audit';
import {
  approveItem,
  refreshItemDiff,
  ROLLED_BACK_ERROR,
  rollbackVersion,
} from '../catalog-import/apply';
import { type Db } from '../catalog/guards';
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
  ROLLED_BACK: ROLLED_BACK_ERROR,
  NOT_EDITABLE: 'IMPORT_ITEM_NOT_EDITABLE',
  NOTHING_TO_ROLLBACK: 'IMPORT_NOTHING_TO_ROLLBACK',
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
  scope: v.scope as 'full' | 'partial',
  rolledBackAt: v.rolledBackAt?.toISOString() ?? null,
  createdAt: v.createdAt.toISOString(),
  finishedAt: v.finishedAt?.toISOString() ?? null,
});

const itemView = (i: typeof items.$inferSelect, currentUpdatedAt?: Date | null) => {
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
    changeKind: i.changeKind,
    changes: i.changes as FieldChange[],
    anomalies: i.anomalies as Anomaly[],
    base: i.baseSnapshot as ProductSnapshot | null,
    presentFields: i.presentFields as DiffField[],
    /** El producto cambió desde la importación (se recalcula al aprobar). */
    stale:
      i.status === 'pending' &&
      i.changeKind !== 'new' &&
      !!i.baseProductUpdatedAt &&
      currentUpdatedAt !== undefined &&
      currentUpdatedAt?.getTime() !== i.baseProductUpdatedAt.getTime(),
    appliedAt: i.status === 'approved' ? (i.decidedAt?.toISOString() ?? null) : null,
    revertedAt: i.revertedAt?.toISOString() ?? null,
  };
};

/** Campos comparables que la edición en línea dejó con valor (o vació). */
function presentAfterEdit(
  previous: DiffField[],
  before: ImportProposal,
  data: ImportProposal,
): DiffField[] {
  const present = new Set(previous);
  const fields: [DiffField, unknown, unknown][] = [
    ['name', before.identification.name, data.identification.name],
    ['office_category', before.identification.officeCategory, data.identification.officeCategory],
    ['base_price', before.commercial.basePrice, data.commercial.basePrice],
    ['currency', before.commercial.currency, data.commercial.currency],
    ['lead_time_weeks', before.commercial.leadTimeWeeks, data.commercial.leadTimeWeeks],
    [
      'certifications',
      JSON.stringify(before.compliance.certifications.map((c) => c.standard).sort()),
      JSON.stringify(data.compliance.certifications.map((c) => c.standard).sort()),
    ],
  ];
  for (const [field, a, b] of fields) {
    if (a === b) continue;
    if (b === null) present.delete(field);
    else present.add(field);
  }
  return [...present];
}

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
  // Prompt 09: "el SKU ya existe" ahora es un modificado (change_kind), no un aviso.
  w.delete('sku_exists');
  if (sku) {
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
    w.delete('sku_duplicate_in_file');
  }
  return [...w];
}

export const catalogImportRouter = router({
  /** Historial de importaciones del tenant (más recientes primero). */
  list: manufacturerProcedure.query(async ({ ctx }) => {
    const { db } = ctx.services;
    await sweepTimeouts(db, ctx.tenantId, ctx.services.now());
    const count = (where: ReturnType<typeof sql>) =>
      sql<number>`(select count(*)::int from ${items} i where i.version_id = ${versions.id}
        and i.tenant_id = ${versions.tenantId} and ${where})`;
    const rows = await db
      .select({
        version: versions,
        pending: count(sql`i.status = 'pending' and i.change_kind <> 'unchanged'`),
        approved: count(sql`i.status = 'approved'`),
        rejected: count(sql`i.status = 'rejected'`),
        new: count(sql`i.change_kind = 'new'`),
        modified: count(sql`i.change_kind = 'modified'`),
        discontinued: count(sql`i.change_kind = 'discontinued'`),
        unchanged: count(sql`i.change_kind = 'unchanged'`),
      })
      .from(versions)
      .where(and(eq(versions.tenantId, ctx.tenantId), isNull(versions.deletedAt)))
      .orderBy(desc(versions.createdAt))
      .limit(50);
    return rows.map((r) => ({
      ...versionView(r.version),
      counts: {
        pending: r.pending,
        approved: r.approved,
        rejected: r.rejected,
        new: r.new,
        modified: r.modified,
        discontinued: r.discontinued,
        unchanged: r.unchanged,
      },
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
            .select({ item: items, current: products.updatedAt })
            .from(items)
            .leftJoin(products, and(eq(products.id, items.productId), isNull(products.deletedAt)))
            .where(and(eq(items.tenantId, ctx.tenantId), eq(items.versionId, version.id)))
            .orderBy(asc(items.sort))
        : [];
    const summary = summarize(
      rows.map((r) => ({
        changeKind: r.item.changeKind,
        status: r.item.status,
        anomalies: r.item.anomalies as Anomaly[],
        revertedAt: r.item.revertedAt,
      })),
    );
    return {
      version: {
        ...versionView(version),
        canRollback: summary.applied > 0,
      },
      summary,
      items: rows.map((r) => itemView(r.item, r.current)),
    };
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
        if (item.changeKind === 'discontinued') {
          throw err('BAD_REQUEST', IMPORT_ERRORS.NOT_EDITABLE);
        }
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
        const presentFields = presentAfterEdit(
          item.presentFields as DiffField[],
          item.data as ImportProposal,
          input.data,
        );
        const diff = await refreshItemDiff(
          tx,
          ctx.tenantId,
          { ...item, data: input.data, presentFields, changeKind: 'new', productId: null },
          now,
        );
        const [updated] = await tx
          .update(items)
          .set({ ...diff, data: input.data, presentFields, warnings, error: null })
          .where(eq(items.id, item.id))
          .returning();
        if (!updated) throw err('NOT_FOUND', IMPORT_ERRORS.ITEM_NOT_FOUND);
        return itemView(updated, diff.baseProductUpdatedAt);
      });
    }),

  /**
   * "Aprobar": cada ítem en su propia transacción. Nuevo → producto en `draft`; modificado →
   * se escriben solo los campos que cambian (con historial); descontinuado → `discontinued`.
   * Los cambios críticos exigen `acknowledgeCritical`. Lo que no se puede aplicar queda
   * pendiente con el motivo (no bloquea al resto).
   */
  approve: manufacturerProcedure
    .input(importApproveInputSchema)
    .mutation(async ({ ctx, input }) => {
      const { db } = ctx.services;
      const version = await loadVersion(db, ctx.tenantId, input.versionId);
      if (version.status !== 'ready') throw err('BAD_REQUEST', IMPORT_ERRORS.NOT_READY);
      if (version.rolledBackAt) throw err('CONFLICT', IMPORT_ERRORS.ROLLED_BACK);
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
      const applied: { itemId: string; productId: string; kind: string }[] = [];
      for (const item of rows) {
        let r: Awaited<ReturnType<typeof approveItem>>;
        try {
          r = await approveItem(
            { services: ctx.services, tenantId: ctx.tenantId, userId: ctx.user.id },
            item,
            {
              acknowledgeCritical: input.acknowledgeCritical,
            },
          );
        } catch (error) {
          if (error instanceof TRPCError && error.message === IMPORT_ERRORS.ROLLED_BACK) {
            results.push({ itemId: item.id, outcome: 'not_pending' });
            continue;
          }
          throw error;
        }
        results.push({ itemId: item.id, ...r });
        if (r.productId)
          applied.push({ itemId: item.id, productId: r.productId, kind: item.changeKind });
      }
      const n = (o: ImportOutcome) => results.filter((r) => r.outcome === o).length;
      const totals = {
        created: n('created'),
        updated: n('updated'),
        discontinued: n('discontinued'),
        needsAck: n('needs_ack'),
        stale: n('stale'),
      };
      if (applied.length > 0) {
        // Quién aprobó y cuándo (actor y fecha del registro de auditoría).
        await recordAudit(db, {
          action: AUDIT_ACTIONS.CATALOG_IMPORT_APPROVED,
          actorId: ctx.user.id,
          tenantId: ctx.tenantId,
          targetType: 'catalog_version',
          targetId: version.id,
          metadata: {
            created: totals.created,
            updated: totals.updated,
            discontinued: totals.discontinued,
            requested: input.itemIds.length,
            acknowledgeCritical: input.acknowledgeCritical,
            items: applied,
          },
        });
      }
      return { results, ...totals };
    }),

  /** "Deshacer esta actualización": restaura los valores anteriores desde el historial. */
  rollback: manufacturerProcedure
    .input(importVersionIdInputSchema)
    .mutation(async ({ ctx, input }) => {
      const { db } = ctx.services;
      const version = await loadVersion(db, ctx.tenantId, input.versionId);
      const [pending] = await db
        .select({ id: items.id })
        .from(items)
        .where(
          and(
            eq(items.tenantId, ctx.tenantId),
            eq(items.versionId, version.id),
            eq(items.status, 'approved'),
            isNull(items.revertedAt),
          ),
        )
        .limit(1);
      if (version.status !== 'ready' || !pending) {
        throw err('BAD_REQUEST', IMPORT_ERRORS.NOTHING_TO_ROLLBACK);
      }
      const result = await rollbackVersion(
        { services: ctx.services, tenantId: ctx.tenantId, userId: ctx.user.id },
        version.id,
      );
      const skipped: Record<string, number> = {};
      for (const s of result.skipped) skipped[s.reason] = (skipped[s.reason] ?? 0) + 1;
      await recordAudit(db, {
        action: AUDIT_ACTIONS.CATALOG_IMPORT_ROLLED_BACK,
        actorId: ctx.user.id,
        tenantId: ctx.tenantId,
        targetType: 'catalog_version',
        targetId: version.id,
        metadata: { reverted: result.reverted, skipped },
      });
      return result;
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
