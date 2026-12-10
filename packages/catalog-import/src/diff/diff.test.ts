import type { DiffField, ImportProposal, ProductSnapshot } from '@gocattalog/domain';
import { describe, expect, it } from 'vitest';

import { rawToProposal } from '../normalize/to-proposal';
import { emptyRawProduct } from '../testing/raw';
import {
  cents,
  diffProposal,
  discontinuedCandidates,
  discontinuedDiff,
  isMassDiscontinue,
  isPriceJump,
  money2,
  summarize,
} from './compare';

const ctx = {
  currency: 'USD' as const,
  allowedCategories: new Set(['task_seating', 'storage', 'executive_seating', 'lounge']),
};

const base = (over: Partial<ProductSnapshot> = {}): ProductSnapshot => ({
  id: '00000000-0000-4000-8000-000000000001',
  sku: 'NB-TS-100',
  name: 'Aria Task Chair',
  officeCategory: 'task_seating',
  basePrice: '685.00',
  currency: 'USD',
  leadTimeWeeks: 2,
  status: 'active',
  updatedAt: new Date('2026-01-01T00:00:00Z').toISOString(),
  certifications: [
    { standard: 'ANSI_BIFMA_X5_1', status: 'certified', documentUrl: 'https://x/doc.pdf' },
    { standard: 'GREENGUARD_GOLD', status: 'certified', documentUrl: 'https://x/gg.pdf' },
    { standard: 'TAA', status: 'not_applicable', documentUrl: null },
  ],
  ...over,
});

/** Propuesta tal como sale del normalizador (lo mismo que ve el pipeline). */
function proposal(raw: Partial<Parameters<typeof rawToProposal>[0]>): {
  proposal: ImportProposal;
  present: Set<DiffField>;
} {
  const p = rawToProposal({ ...emptyRawProduct(), ...raw }, ctx);
  return { proposal: p.data, present: new Set(p.present) };
}

const SAME = {
  sku: 'NB-TS-100',
  name: 'Aria Task Chair',
  category: 'Task seating',
  price: '$685.00',
  leadTime: '2 weeks',
  certifications: ['ANSI/BIFMA X5.1', 'GREENGUARD Gold'],
};

describe('normalización para comparar', () => {
  it('dinero en centavos y con 2 decimales', () => {
    expect(cents('685.00')).toBe(cents(685));
    expect(money2(3950)).toBe('3950.00');
    expect(money2('0.1')).toBe('0.10');
  });
});

describe('diffProposal', () => {
  it('sin cambios: mismo precio con otro formato, nombre con mayúsculas/espacios, otro orden', () => {
    const p = proposal({
      ...SAME,
      name: '  aria   TASK chair ',
      certifications: ['GREENGUARD Gold', 'ANSI/BIFMA X5.1'],
    });
    expect(diffProposal({ ...p, base: base() })).toEqual({
      kind: 'unchanged',
      changes: [],
      anomalies: [],
    });
  });

  it('sin SKU en el catálogo → nuevo', () => {
    expect(diffProposal({ ...proposal(SAME), base: null }).kind).toBe('new');
  });

  it('un campo ausente del archivo no es un cambio (plazo, moneda, certificaciones vacías)', () => {
    const p = proposal({ ...SAME, leadTime: null, price: '685', certifications: [] });
    expect(p.present.has('lead_time_weeks')).toBe(false);
    expect(p.present.has('currency')).toBe(false);
    expect(p.present.has('certifications')).toBe(false);
    expect(diffProposal({ ...p, base: base() }).kind).toBe('unchanged');
  });

  it('$120 → $1,200 se marca "revisar con cuidado" (×10)', () => {
    const p = proposal({ ...SAME, price: '$1,200.00' });
    const d = diffProposal({ ...p, base: base({ basePrice: '120.00' }) });
    expect(d.kind).toBe('modified');
    expect(d.changes).toEqual([{ field: 'base_price', before: '120.00', after: '1200.00' }]);
    expect(d.anomalies).toEqual([
      {
        rule: 'price_jump',
        severity: 'warning',
        field: 'base_price',
        detail: { before: '120.00', after: '1200.00', ratio: 10 },
      },
    ]);
  });

  it('umbral del salto de precio: ×2 o ÷2 se marca; justo por debajo no', () => {
    expect(isPriceJump(120, 240)).toBe(true);
    expect(isPriceJump(120, 60)).toBe(true);
    expect(isPriceJump(120, 239.99)).toBe(false);
    expect(isPriceJump(120, 60.01)).toBe(false);
    expect(isPriceJump(120, 126)).toBe(false);
  });

  it('una certificación que desaparece de una lista completa es crítica', () => {
    const p = proposal({ ...SAME, certifications: ['GREENGUARD Gold'] });
    const d = diffProposal({ ...p, base: base() });
    expect(d.changes).toEqual([
      {
        field: 'certifications',
        before: ['ANSI_BIFMA_X5_1', 'GREENGUARD_GOLD'],
        after: ['GREENGUARD_GOLD'],
        added: [],
        removed: ['ANSI_BIFMA_X5_1'],
      },
    ]);
    expect(d.anomalies).toEqual([
      {
        rule: 'certification_removed',
        severity: 'critical',
        field: 'certifications',
        detail: { standard: 'ANSI_BIFMA_X5_1', status: 'certified' },
      },
    ]);
  });

  it('lista incompleta (una certificación ambigua) → solo se suman, nunca se quitan', () => {
    const p = proposal({ ...SAME, certifications: ['GREENGUARD Gold', 'FSC certified wood'] });
    expect(p.present.has('certifications')).toBe(false);
    expect(diffProposal({ ...p, base: base() }).kind).toBe('unchanged');
    const added = proposal({ ...SAME, certifications: ['CAL 117', 'FSC certified wood'] });
    const d = diffProposal({ ...added, base: base() });
    expect(d.changes[0]).toMatchObject({ added: ['CAL_117'], removed: [] });
    expect(d.anomalies).toEqual([]);
  });

  it('nombre y plazo cambian con valor anterior y nuevo; categoría y moneda se avisan', () => {
    const p = proposal({
      ...SAME,
      name: 'Aria Task Chair II',
      category: 'Executive seating',
      price: '€685.00',
      leadTime: '8 weeks',
    });
    const d = diffProposal({ ...p, base: base() });
    expect(d.changes.map((c) => [c.field, c.before, c.after])).toEqual([
      ['name', 'Aria Task Chair', 'Aria Task Chair II'],
      ['office_category', 'task_seating', 'executive_seating'],
      ['currency', 'USD', 'EUR'],
      ['lead_time_weeks', 2, 8],
    ]);
    expect(d.anomalies.map((a) => [a.rule, a.severity])).toEqual([
      ['category_changed', 'warning'],
      ['currency_changed', 'critical'],
    ]);
  });

  it('un descontinuado que vuelve al catálogo se reactiva como borrador (aviso)', () => {
    const d = diffProposal({ ...proposal(SAME), base: base({ status: 'discontinued' }) });
    expect(d.kind).toBe('modified');
    expect(d.changes).toEqual([{ field: 'status', before: 'discontinued', after: 'draft' }]);
    expect(d.anomalies[0]).toMatchObject({ rule: 'reactivated', severity: 'warning' });
  });
});

describe('descontinuados', () => {
  const active = [
    base(),
    base({ id: '00000000-0000-4000-8000-000000000002', sku: 'NB-ST-700' }),
    base({ id: '00000000-0000-4000-8000-000000000003', sku: 'NB-AC-800', status: 'draft' }),
  ];

  it('solo activos cuyo SKU (sin distinguir mayúsculas) no está en el archivo', () => {
    expect(discontinuedCandidates(active, new Set(['nb-ts-100'])).map((p) => p.sku)).toEqual([
      'NB-ST-700',
    ]);
  });

  it('cotizaciones abiertas y descontinuación masiva se avisan', () => {
    const d = discontinuedDiff(base(), {
      openQuotes: 2,
      mass: { discontinued: 5, active: 7 },
    });
    expect(d.changes).toEqual([{ field: 'status', before: 'active', after: 'discontinued' }]);
    expect(d.anomalies.map((a) => [a.rule, a.severity])).toEqual([
      ['discontinue_in_open_quotes', 'warning'],
      ['mass_discontinue', 'critical'],
    ]);
  });

  it('umbral de descontinuación masiva: más de max(3, 50% de los activos)', () => {
    expect(isMassDiscontinue(3, 4)).toBe(false);
    expect(isMassDiscontinue(4, 4)).toBe(true);
    expect(isMassDiscontinue(5, 10)).toBe(false);
    expect(isMassDiscontinue(6, 10)).toBe(true);
  });
});

describe('summarize', () => {
  it('cuenta por tipo; "sin cambios" no entra en cambios ni pendientes', () => {
    const critical = [
      { rule: 'certification_removed', severity: 'critical', field: null, detail: {} },
    ] as const;
    const s = summarize([
      { changeKind: 'new', status: 'pending', anomalies: [], revertedAt: null },
      { changeKind: 'modified', status: 'pending', anomalies: [...critical], revertedAt: null },
      { changeKind: 'modified', status: 'approved', anomalies: [], revertedAt: null },
      { changeKind: 'discontinued', status: 'approved', anomalies: [], revertedAt: new Date() },
      { changeKind: 'unchanged', status: 'pending', anomalies: [], revertedAt: null },
    ]);
    expect(s).toEqual({
      new: 1,
      modified: 2,
      discontinued: 1,
      unchanged: 1,
      changes: 4,
      critical: 1,
      warning: 0,
      pendingActionable: 2,
      applied: 1,
      reverted: 1,
    });
  });
});
