import {
  ANOMALY_SEVERITY,
  CERTIFICATION_CODES,
  MASS_DISCONTINUE,
  PRICE_JUMP_FACTOR,
  emptyProposal,
  type Anomaly,
  type AnomalyRule,
  type CertificationCode,
  type ChangeKind,
  type DiffField,
  type DiffSummary,
  type FieldChange,
  type ImportItemStatus,
  type ImportProposal,
  type ProductSnapshot,
} from '@gocattalog/domain';

/**
 * Comparación pura (sin base de datos) de una propuesta contra el producto vigente.
 * Reglas: se compara por SKU; un campo que el archivo no traía NO es un cambio.
 */

export interface ItemDiff {
  kind: ChangeKind;
  changes: FieldChange[];
  anomalies: Anomaly[];
}

/* ───────── Normalización para comparar ───────── */

/** Dinero en centavos enteros ("685.00", 685 y 685.0 son iguales). */
export const cents = (v: number | string): number => Math.round(Number(v) * 100);
/** Dinero como texto de 2 decimales ("685.00"). */
export const money2 = (v: number | string): string => (cents(v) / 100).toFixed(2);
/** Nombres: sin espacios de más y sin distinguir mayúsculas. */
export const normName = (v: string) => v.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
export const sameName = (a: string, b: string) => normName(a) === normName(b);

/** Certificaciones que el producto declara tener (certified o pending), ordenadas. */
export const heldStandards = (rows: ProductSnapshot['certifications']): string[] =>
  [...new Set(rows.filter((r) => r.status !== 'not_applicable').map((r) => r.standard))].sort();

const anomaly = (
  rule: AnomalyRule,
  field: DiffField | null,
  detail: Anomaly['detail'] = {},
): Anomaly => ({ rule, severity: ANOMALY_SEVERITY[rule], field, detail });

/* ───────── Anomalías ───────── */

/** ¿El precio se multiplicó o dividió por PRICE_JUMP_FACTOR o más? */
export function isPriceJump(before: number | string, after: number | string): boolean {
  const a = cents(before);
  const b = cents(after);
  if (a <= 0 || b <= 0) return a !== b;
  return b >= PRICE_JUMP_FACTOR * a || b * PRICE_JUMP_FACTOR <= a;
}

export function detectAnomalies(base: ProductSnapshot, changes: FieldChange[]): Anomaly[] {
  const out: Anomaly[] = [];
  const currencyChanged = changes.some((c) => c.field === 'currency');
  for (const c of changes) {
    if (c.field === 'base_price' && !currencyChanged) {
      const before = String(c.before);
      const after = String(c.after);
      if (isPriceJump(before, after)) {
        const ratio =
          cents(before) > 0 ? Math.round((cents(after) / cents(before)) * 100) / 100 : 0;
        out.push(anomaly('price_jump', 'base_price', { before, after, ratio }));
      }
    }
    if (c.field === 'currency') {
      out.push(
        anomaly('currency_changed', 'currency', {
          before: String(c.before),
          after: String(c.after),
        }),
      );
    }
    if (c.field === 'office_category') {
      out.push(
        anomaly('category_changed', 'office_category', {
          before: String(c.before),
          after: String(c.after),
        }),
      );
    }
    if (c.field === 'certifications') {
      for (const standard of c.removed ?? []) {
        const row = base.certifications.find((r) => r.standard === standard);
        out.push(
          anomaly('certification_removed', 'certifications', {
            standard,
            status: row?.status ?? 'pending',
          }),
        );
      }
    }
  }
  return out;
}

/* ───────── Diferencia de un ítem ───────── */

export function diffProposal(input: {
  proposal: ImportProposal;
  present: ReadonlySet<DiffField>;
  base: ProductSnapshot | null;
}): ItemDiff {
  const { proposal: p, present, base } = input;
  if (!base) return { kind: 'new', changes: [], anomalies: [] };
  const changes: FieldChange[] = [];
  const extra: Anomaly[] = [];

  if (base.status === 'discontinued') {
    // Un descontinuado que vuelve al catálogo se reactiva como borrador (igual que "restaurar").
    changes.push({ field: 'status', before: 'discontinued', after: 'draft' });
    extra.push(anomaly('reactivated', 'status'));
  }
  const name = p.identification.name;
  if (present.has('name') && name && !sameName(name, base.name)) {
    changes.push({ field: 'name', before: base.name, after: name.trim() });
  }
  const category = p.identification.officeCategory;
  if (present.has('office_category') && category && category !== base.officeCategory) {
    changes.push({ field: 'office_category', before: base.officeCategory, after: category });
  }
  if (present.has('currency') && p.commercial.currency !== base.currency) {
    changes.push({ field: 'currency', before: base.currency, after: p.commercial.currency });
  }
  const price = p.commercial.basePrice;
  if (present.has('base_price') && price !== null && cents(price) !== cents(base.basePrice)) {
    changes.push({ field: 'base_price', before: money2(base.basePrice), after: money2(price) });
  }
  const lead = p.commercial.leadTimeWeeks;
  if (present.has('lead_time_weeks') && lead !== null && lead !== base.leadTimeWeeks) {
    changes.push({ field: 'lead_time_weeks', before: base.leadTimeWeeks, after: lead });
  }

  const held = heldStandards(base.certifications);
  const proposed: string[] = [
    ...new Set(p.compliance.certifications.map((c) => c.standard as string)),
  ].sort();
  const added = proposed.filter((s) => !held.includes(s));
  // Solo una lista completa permite afirmar que una certificación desapareció.
  const removed = present.has('certifications') ? held.filter((s) => !proposed.includes(s)) : [];
  if (added.length > 0 || removed.length > 0) {
    const after = [...held.filter((s) => !removed.includes(s)), ...added].sort();
    changes.push({ field: 'certifications', before: held, after, added, removed });
  }

  return {
    kind: changes.length > 0 ? 'modified' : 'unchanged',
    changes,
    anomalies: [...extra, ...detectAnomalies(base, changes)],
  };
}

/* ───────── Descontinuados ───────── */

/** Activos del catálogo cuyo SKU no aparece en el archivo (borradores y borrados no cuentan). */
export function discontinuedCandidates(
  active: readonly ProductSnapshot[],
  fileSkusLower: ReadonlySet<string>,
): ProductSnapshot[] {
  return active.filter((p) => p.status === 'active' && !fileSkusLower.has(p.sku.toLowerCase()));
}

export function isMassDiscontinue(discontinued: number, active: number): boolean {
  return discontinued > Math.max(MASS_DISCONTINUE.minCount, active * MASS_DISCONTINUE.share);
}

export function discontinuedDiff(
  base: ProductSnapshot,
  ctx: { openQuotes: number; mass: { discontinued: number; active: number } | null },
): ItemDiff {
  const anomalies: Anomaly[] = [];
  if (ctx.openQuotes > 0) {
    anomalies.push(anomaly('discontinue_in_open_quotes', 'status', { quotes: ctx.openQuotes }));
  }
  if (ctx.mass) {
    anomalies.push(
      anomaly('mass_discontinue', 'status', {
        discontinued: ctx.mass.discontinued,
        active: ctx.mass.active,
      }),
    );
  }
  return {
    kind: 'discontinued',
    changes: [{ field: 'status', before: base.status, after: 'discontinued' }],
    anomalies,
  };
}

/** Datos de una fila "descontinuado" (no viene del archivo: es la foto del producto vigente). */
export function snapshotToProposal(s: ProductSnapshot): ImportProposal {
  const p = emptyProposal({ currency: s.currency });
  p.identification.sku = s.sku;
  p.identification.name = s.name;
  p.identification.officeCategory = s.officeCategory;
  p.commercial.basePrice = Number(s.basePrice);
  p.commercial.leadTimeWeeks = s.leadTimeWeeks;
  p.compliance.certifications = s.certifications
    .filter(
      (c): c is typeof c & { standard: CertificationCode } =>
        c.status !== 'not_applicable' &&
        (CERTIFICATION_CODES as readonly string[]).includes(c.standard),
    )
    .map((c) => ({ standard: c.standard, status: 'pending' as const, documentUrl: null }));
  return p;
}

/* ───────── Resumen ───────── */

export function summarize(
  items: readonly {
    changeKind: ChangeKind;
    status: ImportItemStatus;
    anomalies: readonly Anomaly[];
    revertedAt: Date | string | null;
  }[],
): DiffSummary {
  const s: DiffSummary = {
    new: 0,
    modified: 0,
    discontinued: 0,
    unchanged: 0,
    changes: 0,
    critical: 0,
    warning: 0,
    pendingActionable: 0,
    applied: 0,
    reverted: 0,
  };
  for (const it of items) {
    s[it.changeKind] += 1;
    if (it.changeKind === 'unchanged') continue;
    s.changes += 1;
    if (it.anomalies.some((a) => a.severity === 'critical')) s.critical += 1;
    else if (it.anomalies.length > 0) s.warning += 1;
    if (it.status === 'pending') s.pendingActionable += 1;
    if (it.status === 'approved') {
      if (it.revertedAt) s.reverted += 1;
      else s.applied += 1;
    }
  }
  return s;
}
