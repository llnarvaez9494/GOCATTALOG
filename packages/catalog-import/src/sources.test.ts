import { extractHeuristically } from '@gocattalog/ai-provider';
import { describe, expect, it } from 'vitest';

import { ImportFailure } from './failure';
import { rawToProposal } from './normalize/to-proposal';
import { readPdfPages } from './pdf/read-pdf';
import { sniffImportFile } from './sniff';
import { extractTabular } from './tabular/extract';
import { readCsv } from './tabular/read-csv';
import { readXlsx } from './tabular/read-xlsx';
import {
  buildCsv,
  buildImageOnlyPdf,
  buildSpecSheetPdf,
  buildXlsx,
  corruptPdf,
  SAMPLE_CSV_ES,
  SAMPLE_PRICE_LIST,
  SAMPLE_PRICE_LIST_CATEGORIES,
  SAMPLE_SPEC_SHEET,
} from './testing/fixtures';

const ctx = {
  currency: 'USD' as const,
  allowedCategories: new Set(['task_seating', 'executive_seating', 'guest_seating', 'storage']),
};

const failureOf = async (p: Promise<unknown> | (() => unknown)) => {
  try {
    await (typeof p === 'function' ? p() : p);
  } catch (e) {
    return e instanceof ImportFailure ? e.reason : `other: ${String(e)}`;
  }
  return 'no error';
};

describe('Excel', () => {
  it('lista de precios de muestra → 10 productos con categoría, fila y precio', async () => {
    const bytes = await buildXlsx(SAMPLE_PRICE_LIST);
    const items = extractTabular(await readXlsx(bytes, 5000));
    expect(items).toHaveLength(10);
    const proposals = items.map((i) => rawToProposal(i.raw, ctx, { imageUrl: i.imageUrl ?? null }));
    const byCategory: Record<string, string | null> = {};
    for (const p of proposals) {
      byCategory[p.data.identification.sku ?? '?'] = p.data.identification.officeCategory;
    }
    expect(byCategory).toEqual(SAMPLE_PRICE_LIST_CATEGORIES);
    // Trazabilidad: fila real de la planilla (título, vacía, encabezado y secciones incluidos).
    expect(items[0]?.sourceRef).toEqual({ kind: 'sheet', sheet: 'Price List 2026', row: 5 });
    expect(items[6]?.sourceRef).toEqual({ kind: 'sheet', sheet: 'Price List 2026', row: 13 });
    expect(items[0]?.excerpt).toContain('Código: NB-TS-900');
    // Precios: texto con $, número y fórmula (se usa su resultado).
    expect(proposals.map((p) => p.data.commercial.basePrice)).toEqual([
      1249, 1890, 495, 4500, 3200, 2750.5, 689, 1099, 12900, 3450,
    ]);
    const first = proposals[0];
    expect(first?.data.compliance.certifications.map((c) => c.standard)).toEqual([
      'ANSI_BIFMA_X5_1',
      'LEVEL_2',
    ]);
    expect(first?.data.technical.heightRange).toEqual({ minIn: 38, maxIn: 43 });
    expect(first?.data.commercial.leadTimeWeeks).toBe(8);
    expect(first?.data.specifications.countryOfOrigin).toBe('US');
    // La sección "Almacenamiento" da la categoría a las filas sin categoría propia.
    expect(proposals[6]?.warnings).not.toContain('category_unmapped');
  });

  it('columnas irreconocibles → unrecognized_columns; Excel roto → corrupt_file', async () => {
    const bytes = await buildXlsx([
      {
        name: 'S',
        rows: [
          ['Foo', 'Bar'],
          ['1', '2'],
        ],
      },
    ]);
    expect(await failureOf(async () => extractTabular(await readXlsx(bytes, 5000)))).toBe(
      'unrecognized_columns',
    );
    const broken = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5]);
    expect(await failureOf(readXlsx(broken, 5000))).toBe('corrupt_file');
  });

  it('más filas que el límite → too_many_rows', async () => {
    const bytes = await buildXlsx(SAMPLE_PRICE_LIST);
    expect(await failureOf(readXlsx(bytes, 5))).toBe('too_many_rows');
  });
});

describe('CSV', () => {
  it('";" y coma decimal en español, con BOM', () => {
    const items = extractTabular(
      readCsv(buildCsv(SAMPLE_CSV_ES, { delimiter: ';', bom: true }), 5000),
    );
    expect(items.map((i) => i.sourceRef)).toEqual([
      { kind: 'csv', row: 2 },
      { kind: 'csv', row: 3 },
      { kind: 'csv', row: 4 },
    ]);
    const p = items.map((i) => rawToProposal(i.raw, ctx));
    expect(p.map((x) => x.data.identification.officeCategory)).toEqual([
      'task_seating',
      'storage',
      'meeting_table',
    ]);
    expect(p.map((x) => [x.data.commercial.basePrice, x.data.commercial.currency])).toEqual([
      [1249, 'EUR'],
      [899.5, 'EUR'],
      [2990, 'EUR'],
    ]);
    expect(p[0]?.warnings).toContain('currency_mismatch');
    expect(p[0]?.warnings).toContain('converted_from_cm');
    expect(p[0]?.data.specifications.warrantyYears).toBe(12);
  });

  it('Windows-1252 (Excel en español) se lee con sus acentos', () => {
    const items = extractTabular(
      readCsv(buildCsv(SAMPLE_CSV_ES, { delimiter: ';', encoding: 'latin1' }), 5000),
    );
    expect(items).toHaveLength(3);
    expect(items[0]?.excerpt).toContain('Código: NB-TS-901');
  });
});

describe('PDF', () => {
  it('ficha técnica → 3 productos con página y certificaciones mapeadas', async () => {
    const pages = await readPdfPages(await buildSpecSheetPdf(SAMPLE_SPEC_SHEET), { maxPages: 200 });
    expect(pages.map((p) => p.page)).toEqual([1, 2]);
    expect(pages[0]?.text).toContain('SKU: NB-TS-905');
    const raws = extractHeuristically(pages);
    expect(raws.map((r) => [r.sku, r.page])).toEqual([
      ['NB-TS-905', 1],
      ['NB-TS-906', 1],
      ['NB-WS-310', 2],
    ]);
    const p = raws.map((r) =>
      rawToProposal(r, { ...ctx, allowedCategories: new Set(['task_seating', 'workstation']) }),
    );
    expect(p.map((x) => x.data.compliance.certifications.map((c) => c.standard))).toEqual([
      ['ANSI_BIFMA_X5_1', 'LEVEL_2'],
      ['GREENGUARD_GOLD', 'CAL_117'],
      ['ANSI_BIFMA_X5_5'],
    ]);
    expect(p[2]?.detected[0]?.via).toBe('inferred_from_category');
    expect(
      p.every((x) => x.data.compliance.certifications.every((c) => c.status === 'pending')),
    ).toBe(true);
    // Las imágenes del PDF no se recortan: quedan pendientes.
    expect(p[0]?.data.visual.mainImageUrl).toBeNull();
    expect(p[0]?.warnings).toContain('image_pending');
    expect(p[0]?.data.technical.weightCapacityLbs).toBe(300);
  });

  it('PDF corrupto, truncado o sin texto → falla del archivo (no excepción suelta)', async () => {
    expect(await failureOf(readPdfPages(corruptPdf(), { maxPages: 200 }))).toBe('corrupt_file');
    const valid = await buildSpecSheetPdf(SAMPLE_SPEC_SHEET);
    const truncated = valid.subarray(0, Math.floor(valid.length * 0.4));
    expect(['corrupt_file', 'no_text']).toContain(
      await failureOf(readPdfPages(truncated, { maxPages: 200 })),
    );
    expect(await failureOf(readPdfPages(await buildImageOnlyPdf(), { maxPages: 200 }))).toBe(
      'no_text',
    );
  });
});

describe('tipo de archivo por sus bytes', () => {
  it('reconoce PDF, xlsx y csv; rechaza .xls viejo, ejecutables y SVG', async () => {
    expect(sniffImportFile(await buildSpecSheetPdf([['x']]), 'a.pdf')).toMatchObject({
      kind: 'pdf',
    });
    expect(sniffImportFile(await buildXlsx(SAMPLE_PRICE_LIST), 'a.xlsx')).toMatchObject({
      kind: 'xlsx',
    });
    expect(sniffImportFile(buildCsv(SAMPLE_CSV_ES), 'a.csv')).toMatchObject({ kind: 'csv' });
    expect(
      sniffImportFile(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), 'a.xls'),
    ).toEqual({ error: 'LEGACY_XLS' });
    expect(sniffImportFile(Uint8Array.from([0x4d, 0x5a, 0, 0]), 'a.csv')).toEqual({
      error: 'UNSUPPORTED_TYPE',
    });
    expect(sniffImportFile(new TextEncoder().encode('<svg></svg>'), 'a.svg')).toEqual({
      error: 'UNSUPPORTED_TYPE',
    });
    // Un PDF renombrado a .xlsx sigue siendo PDF (manda el contenido, no el nombre).
    expect(sniffImportFile(await buildSpecSheetPdf([['x']]), 'a.xlsx')).toMatchObject({
      kind: 'pdf',
    });
  });
});
