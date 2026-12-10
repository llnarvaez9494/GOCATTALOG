/**
 * Genera los archivos de prueba manual de la importación (fixtures/):
 *   pnpm --filter @gocattalog/catalog-import fixtures [archivo ...]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildCsv,
  buildImageOnlyPdf,
  buildSpecSheetPdf,
  buildXlsx,
  bulkChangesSheets,
  catalogV2Sheets,
  corruptPdf,
  demoCatalog80Sheets,
  seedCatalogSheets,
  SAMPLE_CSV_ES,
  SAMPLE_PRICE_LIST,
  SAMPLE_SPEC_SHEET,
} from '../src/testing/fixtures';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
mkdirSync(out, { recursive: true });

const files: [string, Uint8Array][] = [
  ['northbeam-price-list.xlsx', await buildXlsx(SAMPLE_PRICE_LIST)],
  ['northbeam-lista-es.csv', buildCsv(SAMPLE_CSV_ES, { delimiter: ';', bom: true })],
  ['northbeam-spec-sheet.pdf', await buildSpecSheetPdf(SAMPLE_SPEC_SHEET)],
  ['northbeam-catalog-2026.xlsx', await buildXlsx(seedCatalogSheets())],
  ['northbeam-catalog-2026-v2.xlsx', await buildXlsx(catalogV2Sheets())],
  ['northbeam-catalog-2026-bulk.xlsx', await buildXlsx(bulkChangesSheets())],
  ['demo-catalog-80.xlsx', await buildXlsx(demoCatalog80Sheets())],
  ['corrupt.pdf', corruptPdf()],
  ['scanned-no-text.pdf', await buildImageOnlyPdf()],
  [
    'unrecognized-columns.csv',
    buildCsv([
      ['Foo', 'Bar', 'Baz'],
      ['1', '2', '3'],
    ]),
  ],
];
// Con nombres como argumentos solo se regeneran esos (los demás no cambian de bytes):
//   pnpm --filter @gocattalog/catalog-import fixtures demo-catalog-80.xlsx
const only = process.argv.slice(2);
for (const [name, bytes] of files) {
  if (only.length > 0 && !only.includes(name)) continue;
  writeFileSync(join(out, name), bytes);
  console.log(`${name} (${String(bytes.length)} bytes)`);
}
