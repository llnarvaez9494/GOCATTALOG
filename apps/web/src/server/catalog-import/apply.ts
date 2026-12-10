import { isQuoted, money2, recomputeItemDiff } from '@gocattalog/catalog-import';
import { and, desc, eq, inArray, isNull, schema } from '@gocattalog/db';
import {
  CURRENCY_CODES,
  hasCritical,
  proposalToForm,
  type Anomaly,
  type DiffField,
  type FieldChange,
  type ImportOutcome,
  type ImportProposal,
  type ProductSnapshot,
  type SnapshotCertification,
} from '@gocattalog/domain';
import { TRPCError } from '@trpc/server';

import {
  assertCategoryAllowed,
  assertOwnedUrls,
  assertSkuFree,
  CATALOG_ERRORS,
  type Db,
} from '../catalog/guards';
import { insertAggregate } from '../catalog/product-aggregate';
import { isUniqueViolation } from '../errors';
import type { Services } from '../trpc';

/**
 * Aplicar y deshacer una actualización de catálogo (Prompt 09). Cada ítem va en su propia
 * transacción: un fallo no bloquea al resto y el resultado se informa por ítem.
 */

const {
  catalogVersions: versions,
  catalogImportItems: items,
  catalogChanges: ledger,
  products,
  productCertifications: certs,
} = schema;

export type ItemRow = typeof items.$inferSelect;
export interface ApplyCtx {
  services: Services;
  tenantId: string;
  userId: string;
}

export const ROLLED_BACK_ERROR = 'IMPORT_ROLLED_BACK';

/** El producto cambió desde que se calculó la diferencia: hay que recalcular y revisar. */
class StaleItemError extends Error {}
/** Un valor nuevo no pasa las reglas del catálogo. */
class InvalidChangeError extends Error {}

const err = (code: TRPCError['code'], message: string) => new TRPCError({ code, message });

/** La versión sigue abierta (no se deshizo). FOR SHARE: no compite con otra aprobación. */
async function assertVersionOpen(tx: Db, tenantId: string, versionId: string) {
  const [v] = await tx
    .select({ rolledBackAt: versions.rolledBackAt })
    .from(versions)
    .where(and(eq(versions.tenantId, tenantId), eq(versions.id, versionId)))
    .for('share')
    .limit(1);
  if (!v || v.rolledBackAt) throw err('CONFLICT', ROLLED_BACK_ERROR);
}

async function lockProduct(tx: Db, tenantId: string, productId: string) {
  const [p] = await tx
    .select()
    .from(products)
    .where(and(eq(products.tenantId, tenantId), eq(products.id, productId)))
    .for('update')
    .limit(1);
  return p ?? null;
}

async function currentCertifications(tx: Db, productId: string): Promise<SnapshotCertification[]> {
  const rows = await tx
    .select({ standard: certs.standard, status: certs.status, documentUrl: certs.documentUrl })
    .from(certs)
    .where(eq(certs.productId, productId));
  return rows.sort((a, b) => a.standard.localeCompare(b.standard));
}

/** Columna de products de cada campo escalar comparado. */
const COLUMN = {
  name: 'name',
  office_category: 'officeCategory',
  base_price: 'basePrice',
  currency: 'currency',
  lead_time_weeks: 'leadTimeWeeks',
  status: 'status',
} as const satisfies Partial<Record<DiffField, keyof typeof products.$inferSelect>>;
type ScalarField = keyof typeof COLUMN;
const isScalar = (f: DiffField): f is ScalarField => f in COLUMN;

/** Valida el valor nuevo de un campo escalar y lo deja listo para escribir. */
async function scalarValue(
  tx: Db,
  tenantId: string,
  change: FieldChange,
): Promise<string | number | null> {
  const v = change.after;
  switch (change.field) {
    case 'name':
      if (typeof v !== 'string' || v.trim().length < 1 || v.trim().length > 160) break;
      return v.trim();
    case 'office_category':
      if (typeof v !== 'string') break;
      await assertCategoryAllowed(tx, tenantId, v);
      return v;
    case 'base_price': {
      const n = Number(v);
      if (v === null || !Number.isFinite(n) || n < 0 || n > 10_000_000) break;
      return money2(n);
    }
    case 'currency':
      if (typeof v !== 'string' || !(CURRENCY_CODES as readonly string[]).includes(v)) break;
      return v;
    case 'lead_time_weeks':
      if (v === null) return null;
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 104) break;
      return v;
    case 'status':
      if (v !== 'draft' && v !== 'active' && v !== 'discontinued') break;
      return v;
    default:
      break;
  }
  throw new InvalidChangeError(change.field);
}

/** Aplica un modificado o descontinuado sobre el producto, con historial por campo. */
async function applyChanges(tx: Db, ctx: ApplyCtx, item: ItemRow, now: Date): Promise<string> {
  if (!item.productId || !item.baseProductUpdatedAt) throw new StaleItemError();
  const row = await lockProduct(tx, ctx.tenantId, item.productId);
  if (!row || row.deletedAt || row.updatedAt.getTime() !== item.baseProductUpdatedAt.getTime()) {
    throw new StaleItemError();
  }
  const changes = item.changes as FieldChange[];
  const set: Record<string, unknown> = { updatedAt: now };
  const history: { field: DiffField; oldValue: unknown; newValue: unknown }[] = [];
  for (const c of changes) {
    if (c.field === 'certifications') continue;
    if (!isScalar(c.field)) continue;
    const column = COLUMN[c.field];
    const value = await scalarValue(tx, ctx.tenantId, c);
    history.push({ field: c.field, oldValue: row[column], newValue: value });
    set[column] = value;
    if (c.field === 'lead_time_weeks') set.availabilityUpdatedAt = now;
  }
  const certChange = changes.find((c) => c.field === 'certifications');
  if (certChange) {
    const before = await currentCertifications(tx, row.id);
    const removed = certChange.removed ?? [];
    const added = (certChange.added ?? []).filter((s) => !before.some((b) => b.standard === s));
    if (removed.length > 0) {
      await tx
        .delete(certs)
        .where(and(eq(certs.productId, row.id), inArray(certs.standard, removed)));
    }
    if (added.length > 0) {
      await tx
        .insert(certs)
        .values(
          added.map((standard) => ({
            tenantId: ctx.tenantId,
            productId: row.id,
            standard,
            status: 'pending' as const,
            documentUrl: null,
          })),
        )
        .onConflictDoNothing();
    }
    history.push({
      field: 'certifications',
      oldValue: before,
      newValue: await currentCertifications(tx, row.id),
    });
  }
  await tx.update(products).set(set).where(eq(products.id, row.id));
  if (history.length > 0) {
    await tx.insert(ledger).values(
      history.map((h) => ({
        tenantId: ctx.tenantId,
        versionId: item.versionId,
        productId: row.id,
        itemId: item.id,
        field: h.field,
        oldValue: h.oldValue,
        newValue: h.newValue,
        status: 'applied' as const,
      })),
    );
  }
  return row.id;
}

/** Nuevo: crea el producto en borrador (mismo camino que el Prompt 08). */
async function applyNew(tx: Db, ctx: ApplyCtx, item: ItemRow, now: Date): Promise<string> {
  const check = proposalToForm(item.data as ImportProposal);
  if (!check.ok) throw new InvalidChangeError(check.missing.length > 0 ? 'incomplete' : 'invalid');
  const form = check.form;
  assertOwnedUrls(ctx.services, ctx.tenantId, form);
  await assertCategoryAllowed(tx, ctx.tenantId, form.identification.officeCategory);
  try {
    await assertSkuFree(tx, ctx.tenantId, form.identification.sku);
  } catch {
    // Alguien creó ese SKU después de importar: ahora es un "modificado".
    throw new StaleItemError();
  }
  const pid = await insertAggregate(tx, ctx.tenantId, form, now);
  await tx.update(products).set({ updatedAt: now }).where(eq(products.id, pid));
  return pid;
}

/** Recalcula la diferencia del ítem contra el catálogo actual (tras un "stale"). */
export async function refreshItemDiff(db: Db, tenantId: string, item: ItemRow, now: Date) {
  const r = await recomputeItemDiff(db, tenantId, {
    data: item.data as ImportProposal,
    presentFields: item.presentFields as DiffField[],
    changeKind: item.changeKind,
    productId: item.productId,
    baseSnapshot: item.baseSnapshot as ProductSnapshot | null,
  });
  return {
    changeKind: r.kind,
    changes: r.changes,
    anomalies: r.anomalies,
    productId: r.productId,
    baseSnapshot: r.baseSnapshot,
    baseProductUpdatedAt: r.baseProductUpdatedAt,
    updatedAt: now,
  };
}

/** Aprueba un ítem: aplica su cambio y devuelve el resultado. */
export async function approveItem(
  ctx: ApplyCtx,
  item: ItemRow,
  opts: { acknowledgeCritical: boolean },
): Promise<{ outcome: ImportOutcome; productId?: string }> {
  const { db } = ctx.services;
  if (item.status !== 'pending') return { outcome: 'not_pending' };
  if (item.changeKind === 'unchanged') return { outcome: 'unchanged' };
  if (hasCritical(item.anomalies as Anomaly[]) && !opts.acknowledgeCritical) {
    return { outcome: 'needs_ack' };
  }
  const now = ctx.services.now();
  try {
    const productId = await db.transaction(async (tx) => {
      await assertVersionOpen(tx, ctx.tenantId, item.versionId);
      const pid =
        item.changeKind === 'new'
          ? await applyNew(tx, ctx, item, now)
          : await applyChanges(tx, ctx, item, now);
      const [done] = await tx
        .update(items)
        .set({
          status: 'approved',
          productId: pid,
          error: null,
          decidedAt: now,
          decidedBy: ctx.userId,
          appliedProductUpdatedAt: now,
          updatedAt: now,
        })
        .where(and(eq(items.id, item.id), eq(items.status, 'pending')))
        .returning({ id: items.id });
      // Otro request lo decidió entre la lectura y ahora: se deshace todo.
      if (!done) throw err('CONFLICT', 'IMPORT_ITEM_NOT_PENDING');
      return pid;
    });
    const outcome: ImportOutcome =
      item.changeKind === 'new'
        ? 'created'
        : item.changeKind === 'discontinued'
          ? 'discontinued'
          : 'updated';
    return { outcome, productId };
  } catch (error) {
    if (error instanceof StaleItemError) {
      await db
        .update(items)
        .set({ ...(await refreshItemDiff(db, ctx.tenantId, item, now)), error: 'stale' })
        .where(and(eq(items.id, item.id), eq(items.status, 'pending')));
      return { outcome: 'stale' };
    }
    let outcome: ImportOutcome | null = null;
    if (error instanceof InvalidChangeError) {
      outcome = error.message === 'incomplete' ? 'incomplete' : 'invalid';
    } else if (error instanceof TRPCError) {
      if (error.message === 'IMPORT_ITEM_NOT_PENDING') return { outcome: 'not_pending' };
      if (error.message === CATALOG_ERRORS.CATEGORY_NOT_ALLOWED) outcome = 'category_not_allowed';
      if (error.message === CATALOG_ERRORS.FOREIGN_ASSET_URL) outcome = 'foreign_url';
    } else if (isUniqueViolation(error)) {
      outcome = 'sku_exists';
    }
    if (!outcome) throw error;
    await db.update(items).set({ error: outcome }).where(eq(items.id, item.id));
    return { outcome };
  }
}

/* ───────── Deshacer ───────── */

export type RollbackSkipReason = 'changed_since' | 'in_use' | 'missing';
export interface RollbackResult {
  reverted: number;
  skipped: { itemId: string; sku: string | null; reason: RollbackSkipReason }[];
}

class SkipError extends Error {
  constructor(readonly reason: RollbackSkipReason) {
    super(reason);
  }
}

/** Restaura las certificaciones de antes: quita las agregadas y repone las quitadas. */
async function restoreCertifications(
  tx: Db,
  tenantId: string,
  productId: string,
  oldRows: SnapshotCertification[],
  newRows: SnapshotCertification[],
) {
  const oldStd = new Set(oldRows.map((r) => r.standard));
  const newStd = new Set(newRows.map((r) => r.standard));
  const toDelete = [...newStd].filter((s) => !oldStd.has(s));
  const toRestore = oldRows.filter((r) => !newStd.has(r.standard));
  if (toDelete.length > 0) {
    await tx
      .delete(certs)
      .where(and(eq(certs.productId, productId), inArray(certs.standard, toDelete)));
  }
  if (toRestore.length > 0) {
    await tx
      .insert(certs)
      .values(toRestore.map((r) => ({ tenantId, productId, ...r })))
      .onConflictDoNothing();
  }
}

/**
 * "Deshacer esta actualización": revierte los ítems aplicados de la versión, del último al
 * primero. Un producto que alguien cambió después (o un producto nuevo ya cotizado) se salta:
 * nunca se pisa trabajo posterior.
 */
export async function rollbackVersion(ctx: ApplyCtx, versionId: string): Promise<RollbackResult> {
  const { db } = ctx.services;
  const now = ctx.services.now();
  await db
    .update(versions)
    .set({ rolledBackAt: now, rolledBackBy: ctx.userId, updatedAt: now })
    .where(
      and(
        eq(versions.tenantId, ctx.tenantId),
        eq(versions.id, versionId),
        isNull(versions.rolledBackAt),
      ),
    );
  const applied = await db
    .select()
    .from(items)
    .where(
      and(
        eq(items.tenantId, ctx.tenantId),
        eq(items.versionId, versionId),
        eq(items.status, 'approved'),
        isNull(items.revertedAt),
      ),
    )
    .orderBy(desc(items.decidedAt), desc(items.sort));

  const result: RollbackResult = { reverted: 0, skipped: [] };
  for (const item of applied) {
    try {
      await db.transaction(async (tx) => {
        if (!item.productId || !item.appliedProductUpdatedAt) throw new SkipError('missing');
        const row = await lockProduct(tx, ctx.tenantId, item.productId);
        if (!row || row.deletedAt) throw new SkipError('missing');
        if (row.updatedAt.getTime() !== item.appliedProductUpdatedAt.getTime()) {
          throw new SkipError('changed_since');
        }
        if (item.changeKind === 'new') {
          if (await isQuoted(tx, row.id)) throw new SkipError('in_use');
          await tx
            .update(products)
            .set({ deletedAt: now, updatedAt: now })
            .where(eq(products.id, row.id));
        } else {
          const history = await tx
            .select()
            .from(ledger)
            .where(and(eq(ledger.itemId, item.id), isNull(ledger.revertedAt)));
          const set: Record<string, unknown> = { updatedAt: now };
          for (const h of history) {
            const field = h.field as DiffField;
            if (field === 'certifications') {
              await restoreCertifications(
                tx,
                ctx.tenantId,
                row.id,
                h.oldValue as SnapshotCertification[],
                h.newValue as SnapshotCertification[],
              );
            } else if (isScalar(field)) {
              set[COLUMN[field]] = h.oldValue;
              if (field === 'lead_time_weeks') set.availabilityUpdatedAt = now;
            }
          }
          await tx.update(products).set(set).where(eq(products.id, row.id));
          await tx
            .update(ledger)
            .set({ revertedAt: now, revertedBy: ctx.userId })
            .where(and(eq(ledger.itemId, item.id), isNull(ledger.revertedAt)));
        }
        await tx
          .update(items)
          .set({ revertedAt: now, revertedBy: ctx.userId, updatedAt: now })
          .where(eq(items.id, item.id));
      });
      result.reverted += 1;
    } catch (error) {
      if (!(error instanceof SkipError)) throw error;
      const data = item.data as ImportProposal;
      result.skipped.push({
        itemId: item.id,
        sku: data.identification.sku,
        reason: error.reason,
      });
    }
  }
  return result;
}
