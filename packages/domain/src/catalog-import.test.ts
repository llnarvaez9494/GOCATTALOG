import { describe, expect, it } from 'vitest';

import {
  emptyProposal,
  importProposalSchema,
  isRetryableFailure,
  proposalToForm,
  sourceRefSchema,
  type ImportProposal,
} from './catalog-import';

const complete = (): ImportProposal => {
  const p = emptyProposal({ currency: 'USD' });
  return {
    ...p,
    identification: {
      ...p.identification,
      sku: 'NB-TS-900',
      name: 'Arc Task Chair',
      officeCategory: 'task_seating',
      status: 'active',
    },
    commercial: { ...p.commercial, basePrice: 1249 },
  };
};

describe('importProposalSchema', () => {
  it('acepta una propuesta casi vacía (lo que la extracción no encontró queda null)', () => {
    const parsed = importProposalSchema.safeParse(emptyProposal({ currency: 'USD' }));
    expect(parsed.success).toBe(true);
  });

  it('valida la referencia de origen', () => {
    expect(sourceRefSchema.safeParse({ kind: 'pdf', page: 3 }).success).toBe(true);
    expect(sourceRefSchema.safeParse({ kind: 'sheet', sheet: 'Hoja1', row: 12 }).success).toBe(
      true,
    );
    expect(sourceRefSchema.safeParse({ kind: 'pdf', page: 0 }).success).toBe(false);
  });
});

describe('proposalToForm', () => {
  it('lista cada obligatorio que falta', () => {
    const r = proposalToForm(emptyProposal({ currency: 'USD' }));
    expect(r).toEqual({
      ok: false,
      missing: ['sku', 'name', 'officeCategory', 'basePrice'],
      issues: [],
    });
  });

  it('fuerza el estado draft', () => {
    const r = proposalToForm(complete());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.form.identification.status).toBe('draft');
      expect(r.form.identification.sku).toBe('NB-TS-900');
    }
  });

  it('devuelve los problemas de las reglas cruzadas (quickship sin días)', () => {
    const p = complete();
    p.commercial.quickship = true;
    const r = proposalToForm(p);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues).toContain('commercial.quickshipLeadTimeDays');
  });
});

it('solo las fallas ajenas al archivo se reintentan', () => {
  expect(isRetryableFailure('timeout')).toBe(true);
  expect(isRetryableFailure('corrupt_file')).toBe(false);
  expect(isRetryableFailure(null)).toBe(false);
});
