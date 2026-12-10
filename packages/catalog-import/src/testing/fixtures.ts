import ExcelJS from 'exceljs';
import { PDFDocument, StandardFonts } from 'pdf-lib';

/**
 * Archivos de prueba generados por código (tests y `pnpm fixtures` para la prueba manual).
 * Los datos son de demostración: Northbeam es el tenant ficticio del seed.
 */

export type Cell = string | number | null | { formula: string; result: number };

export async function buildXlsx(sheets: { name: string; rows: Cell[][] }[]): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  for (const sheet of sheets) {
    const ws = wb.addWorksheet(sheet.name);
    sheet.rows.forEach((cells, r) => {
      cells.forEach((value, c) => {
        if (value === null) return;
        ws.getCell(r + 1, c + 1).value = value;
      });
    });
  }
  const buffer = await wb.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}

export function buildCsv(
  rows: string[][],
  options: { delimiter?: string; encoding?: 'utf8' | 'latin1'; bom?: boolean } = {},
): Uint8Array {
  const d = options.delimiter ?? ',';
  const text = rows
    .map((r) => r.map((c) => (/[",;\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(d))
    .join('\r\n');
  if (options.encoding === 'latin1') {
    return Uint8Array.from({ length: text.length }, (_, i) => text.charCodeAt(i) & 0xff);
  }
  const body = new TextEncoder().encode(text);
  return options.bom ? Uint8Array.from([0xef, 0xbb, 0xbf, ...body]) : body;
}

/** PDF de texto (Helvetica): una página por arreglo de líneas. */
export async function buildSpecSheetPdf(pages: string[][]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = doc.addPage([612, 792]);
    lines.forEach((line, i) => {
      if (line) page.drawText(line, { x: 54, y: 740 - i * 18, size: 11, font });
    });
  }
  return doc.save();
}

/** PDF con una página sin texto (solo un rectángulo): simula un escaneo. */
export async function buildImageOnlyPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]).drawRectangle({ x: 50, y: 50, width: 200, height: 200 });
  return doc.save();
}

/** Encabezado de PDF y basura: ningún lector lo puede abrir. */
export function corruptPdf(): Uint8Array {
  const junk = new TextEncoder().encode('%PDF-1.7\n%âãÏÓ\n1 0 obj <</Type /Catalog /Pages 9 0 R');
  return Uint8Array.from([...junk, ...Array.from({ length: 512 }, (_, i) => (i * 37) % 251)]);
}

/** Lista de precios de muestra: 10 productos, encabezados en español/inglés, secciones. */
export const SAMPLE_PRICE_LIST: { name: string; rows: Cell[][] }[] = [
  {
    name: 'Price List 2026',
    rows: [
      ['Northbeam Furniture — Lista de precios 2026'],
      [],
      [
        'Código',
        'Nombre del producto',
        'Categoría',
        'Precio (USD)',
        'Dimensions (in)',
        'Certifications',
        'Lead time',
        'Country of origin',
      ],
      ['Seating'],
      [
        'NB-TS-900',
        'Arc Task Chair',
        'Task chair',
        '$1,249.00',
        'W 27 x D 26 x H 38-43',
        'ANSI/BIFMA X5.1; LEVEL 2',
        '6-8 weeks',
        'USA',
      ],
      [
        'NB-EX-910',
        'Summit Executive Chair',
        'Silla ejecutiva',
        1890,
        'W 29 x D 28 x H 44-48',
        'BIFMA X5.1',
        '8 weeks',
        'Made in USA',
      ],
      [
        'NB-GS-920',
        'Pivot Guest Chair',
        'Visitor chair',
        '$495',
        'W 23 x D 22 x H 33',
        'GREENGUARD Gold',
        '4 weeks',
        'Mexico',
      ],
      ['Tables & Benching'],
      [
        'NB-BN-930',
        'Range Bench 4-Pack',
        'Benching',
        '4,500.00',
        'W 120 x D 60 x H 29',
        'ANSI/BIFMA X5.5',
        '10 weeks',
        'USA',
      ],
      [
        'NB-MT-940',
        'Forum Conference Table',
        'Mesa de juntas',
        '$3,200',
        'W 144 x D 48 x H 29',
        '',
        '10 weeks',
        'Canada',
      ],
      [
        'NB-WS-950',
        'Grid Workstation',
        'Workstation',
        2750.5,
        'W 66 x D 30 x H 29',
        'LEVEL 1',
        '12 weeks',
        'USA',
      ],
      ['Almacenamiento'],
      [
        'NB-ST-960',
        'Tall Pedestal',
        null,
        '$689',
        'W 15 x D 23 x H 28',
        'BIFMA X5.9',
        '6 weeks',
        'USA',
      ],
      [
        'NB-ST-961',
        'Lateral File',
        null,
        { formula: '1000+99', result: 1099 },
        'W 36 x D 20 x H 52',
        '',
        '6 weeks',
        'USA',
      ],
      [
        'NB-AC-970',
        'Hush Phone Booth',
        'Acoustic pod',
        '$12,900',
        'W 40 x D 40 x H 90',
        'GREENGUARD',
        '14 weeks',
        'Denmark',
      ],
      [
        'NB-LG-980',
        'Harbor Sofa',
        'Lounge',
        '$3,450',
        'W 84 x D 34 x H 31',
        'CAL 117',
        '8 weeks',
        'Italy',
      ],
    ],
  },
  {
    name: 'Notes',
    rows: [['Precios sujetos a cambio sin previo aviso.'], ['Freight not included.']],
  },
];

/** Categoría esperada de cada fila de SAMPLE_PRICE_LIST (SKU → código). */
export const SAMPLE_PRICE_LIST_CATEGORIES: Record<string, string> = {
  'NB-TS-900': 'task_seating',
  'NB-EX-910': 'executive_seating',
  'NB-GS-920': 'guest_seating',
  'NB-BN-930': 'benching',
  'NB-MT-940': 'meeting_table',
  'NB-WS-950': 'workstation',
  'NB-ST-960': 'storage',
  'NB-ST-961': 'storage',
  'NB-AC-970': 'acoustic',
  'NB-LG-980': 'lounge',
};

/** CSV en español: ";" como separador y coma decimal (Excel en configuración regional es/fr). */
export const SAMPLE_CSV_ES: string[][] = [
  ['Código', 'Nombre', 'Categoría', 'Precio', 'Medidas', 'Certificaciones', 'Garantía'],
  [
    'NB-TS-901',
    'Silla Arc Malla',
    'Silla operativa',
    '1.249,00 €',
    'Ancho 68 x Fondo 66 x Alto 97-109 cm',
    'ANSI/BIFMA X5.1; LEVEL 2',
    '12 años',
  ],
  [
    'NB-ST-962',
    'Archivero lateral',
    'Almacenamiento',
    '899,50 €',
    'Ancho 91 x Fondo 51 x Alto 132 cm',
    'BIFMA X5.9',
    '10 años',
  ],
  ['NB-MT-941', 'Mesa de juntas Forum', 'Mesa de juntas', '2.990,00 €', '', 'GREENGUARD', '5 años'],
];

/** Ficha técnica de muestra: 2 páginas, 3 productos, certificaciones en distintas formas. */
export const SAMPLE_SPEC_SHEET: string[][] = [
  [
    'Northbeam Seating - Spec Sheet 2026',
    '',
    'Arc Task Chair Mesh',
    'SKU: NB-TS-905',
    'Category: Task seating',
    'List Price: $1,349.00',
    'Dimensions: W 27 x D 26 x H 38-43 in',
    'Materials: Frame: aluminum; Seat: mesh',
    'Certifications: ANSI/BIFMA X5.1-2017, LEVEL® 2 Certified',
    'Weight capacity: 300 lbs',
    'Warranty: 12 years',
    'Country of origin: Made in USA',
    '',
    'Arc Stool',
    'Model No.: NB-TS-906',
    'Category: Stool',
    'Price: $899',
    'Certifications: UL GREENGUARD Gold, CAL 117',
  ],
  [
    'Ledger Height-Adjustable Workstation',
    'SKU: NB-WS-310',
    'Category: Workstation desk',
    'Price: $2,150.00',
    'Dimensions: W 60 x D 30 x H 25-50 in',
    'Certifications: Meets ANSI/BIFMA standards',
    'Lead time: 6-8 weeks',
  ],
];

/* ───────── Prompt 09: actualización de catálogo (diferencias) ───────── */

export const CATALOG_HEADER: Cell[] = [
  'Código',
  'Nombre del producto',
  'Categoría',
  'Precio (USD)',
  'Lead time',
  'Certifications',
];

/**
 * Copia literal de los 8 productos del seed de Northbeam (packages/db/src/seed/data.ts), tal como
 * los exportaría el fabricante. Subirla con alcance "completo" debe dar 0 cambios (lo verifica
 * el test de integración). Las certificaciones not_applicable del seed no se listan.
 */
export const NORTHBEAM_SEED_CATALOG: Cell[][] = [
  [
    'NB-TS-100',
    'Aria Task Chair',
    'Task seating',
    '$685.00',
    '2 weeks',
    'ANSI/BIFMA X5.1; GREENGUARD Gold; LEVEL 2',
  ],
  [
    'NB-EX-200',
    'Summit Executive Chair',
    'Executive seating',
    '$1,450.00',
    '6 weeks',
    'ANSI/BIFMA X5.1; CAL 117; GREENGUARD',
  ],
  [
    'NB-GS-300',
    'Loop Guest Chair',
    'Guest seating',
    '$395.00',
    '1 week',
    'ANSI/BIFMA X5.1; TB 117-2013',
  ],
  [
    'NB-BN-400',
    'Crew Benching System',
    'Benching',
    '$3,200.00',
    '8 weeks',
    'ANSI/BIFMA X5.5; LEVEL 1',
  ],
  [
    'NB-WS-500',
    'Grid Workstation',
    'Workstation',
    '$2,650.00',
    '7 weeks',
    'ANSI/BIFMA X5.5; BAA; GREENGUARD',
  ],
  ['NB-MT-600', 'Forum Meeting Table', 'Meeting table', '$2,100.00', '5 weeks', 'ANSI/BIFMA X5.5'],
  ['NB-ST-700', 'Ledger Credenza', 'Storage', '$1,280.00', '2 weeks', 'ANSI/BIFMA X5.9; LEVEL 2'],
  ['NB-AC-800', 'Hush Acoustic Panel', 'Acoustic', '$240.00', '9 weeks', 'GREENGUARD'],
];

const catalogSheet = (rows: Cell[][]) => [
  { name: 'Catalog 2026', rows: [CATALOG_HEADER, ...rows] },
];

/** Catálogo vigente (seed) como Excel. */
export const seedCatalogSheets = () => catalogSheet(NORTHBEAM_SEED_CATALOG);

/**
 * Versión 2 del catálogo. Resumen esperado: 1 nuevo, 3 modificados, 1 descontinuado, 4 sin cambios.
 * - NB-TS-110 nuevo.
 * - NB-GS-300: $395.00 → $3,950.00 (salto ×10 → "Revisar con cuidado").
 * - NB-TS-100: desaparece ANSI/BIFMA X5.1 (→ "Crítico").
 * - NB-EX-200: cambia nombre y plazo (6 → 8 semanas).
 * - NB-ST-700: ya no está (→ descontinuado; además figura en una cotización abierta).
 */
export function catalogV2Rows(): Cell[][] {
  const rows = NORTHBEAM_SEED_CATALOG.filter((r) => r[0] !== 'NB-ST-700').map((r) => [...r]);
  const bySku = (sku: string): Cell[] => rows.find((r) => r[0] === sku) ?? [];
  bySku('NB-GS-300')[3] = '$3,950.00';
  bySku('NB-TS-100')[5] = 'GREENGUARD Gold; LEVEL 2';
  const ex = bySku('NB-EX-200');
  ex[1] = 'Summit Executive Chair II';
  ex[4] = '8 weeks';
  rows.push([
    'NB-TS-110',
    'Aria Task Chair Mesh',
    'Task seating',
    '$725.00',
    '3 weeks',
    'ANSI/BIFMA X5.1',
  ]);
  return rows;
}
export const catalogV2Sheets = () => catalogSheet(catalogV2Rows());

/** 20 cambios sin críticos: los 8 del seed con +5% de precio y 12 SKU nuevos. */
export function bulkChangesRows(): Cell[][] {
  const updated: Cell[][] = NORTHBEAM_SEED_CATALOG.map((r) => {
    const cell = r[3];
    const price = Number((typeof cell === 'string' ? cell : '').replace(/[$,]/g, ''));
    const next = (Math.round(price * 105) / 100).toFixed(2);
    return [r[0] ?? null, r[1] ?? null, r[2] ?? null, `USD ${next}`, r[4] ?? null, r[5] ?? null];
  });
  const categories = ['Task seating', 'Benching', 'Storage'];
  const added: Cell[][] = Array.from({ length: 12 }, (_, i) => [
    `NB-BK-${String(i + 1).padStart(3, '0')}`,
    `Batch Product ${String(i + 1)}`,
    categories[i % categories.length] ?? 'Storage',
    `USD ${String(100 + i * 10)}.00`,
    '4 weeks',
    '',
  ]);
  return [...updated, ...added];
}
export const bulkChangesSheets = () => catalogSheet(bulkChangesRows());
