import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { OFFICE_CATEGORY_CODES } from '@gocattalog/domain';
import { describe, expect, it } from 'vitest';

import { rawToProposal } from './normalize/to-proposal';
import { extractTabular } from './tabular/extract';
import { readXlsx } from './tabular/read-xlsx';
import { buildXlsx, demoCatalog80Sheets } from './testing/fixtures';

/** fixtures/demo-catalog-80.xlsx (Prompt 10): catálogo ficticio para la demo de Laura. */
const FILE = join(import.meta.dirname, '..', 'fixtures', 'demo-catalog-80.xlsx');
const ctx = { currency: 'USD' as const, allowedCategories: new Set<string>(OFFICE_CATEGORY_CODES) };

describe('demo-catalog-80.xlsx', () => {
  it('el archivo del repo coincide con el generador (no quedó desactualizado)', async () => {
    const fromDisk = extractTabular(await readXlsx(new Uint8Array(readFileSync(FILE)), 5000));
    const fromCode = extractTabular(await readXlsx(await buildXlsx(demoCatalog80Sheets()), 5000));
    expect(fromDisk.map((i) => i.raw)).toEqual(fromCode.map((i) => i.raw));
  });

  it('80 productos únicos, todos con categoría y precio válidos, con campos pendientes', async () => {
    const items = extractTabular(await readXlsx(new Uint8Array(readFileSync(FILE)), 5000));
    expect(items).toHaveLength(80);
    const proposals = items.map((i) => rawToProposal(i.raw, ctx, { imageUrl: null }));
    const skus = proposals.map((p) => p.data.identification.sku);
    expect(new Set(skus).size).toBe(80);
    for (const p of proposals) {
      expect(p.data.identification.officeCategory, p.data.identification.sku ?? '?').not.toBeNull();
      expect(p.data.commercial.basePrice).toBeGreaterThan(0);
    }
    // Las 11 categorías de oficina aparecen.
    const categories = new Set(proposals.map((p) => p.data.identification.officeCategory));
    expect(categories.size).toBe(11);
    // Certificaciones reconocidas (BIFMA y LEVEL entre ellas) y filas sin ninguna.
    const standards = proposals.flatMap((p) =>
      p.data.compliance.certifications.map((c) => c.standard),
    );
    expect(standards).toContain('ANSI_BIFMA_X5_1');
    expect(standards.some((s) => s.startsWith('LEVEL'))).toBe(true);
    const withoutCerts = proposals.filter((p) => p.data.compliance.certifications.length === 0);
    expect(withoutCerts.length).toBeGreaterThan(5);
    // Plazo en blanco en algunas filas → queda pendiente para que Laura lo complete.
    const withoutLead = proposals.filter((p) => p.data.commercial.leadTimeWeeks === null);
    expect(withoutLead.length).toBeGreaterThan(5);
  });
});
