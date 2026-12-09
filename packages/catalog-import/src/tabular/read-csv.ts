import Papa from 'papaparse';

import { ImportFailure } from '../failure';
import { decodeText } from '../text';
import type { Sheet } from './types';

/** CSV con separador detectado (`,` `;` tab), BOM y codificación de Excel en español. */
export function readCsv(bytes: Uint8Array, maxRows: number): Sheet[] {
  const text = decodeText(bytes);
  const parsed = Papa.parse<string[]>(text, { skipEmptyLines: false });
  const rows: Sheet['rows'] = [];
  parsed.data.forEach((cells, i) => {
    const trimmed = cells.map((c) => (typeof c === 'string' ? c.trim() : ''));
    if (trimmed.some(Boolean)) rows.push({ row: i + 1, cells: trimmed });
  });
  if (rows.length > maxRows)
    throw new ImportFailure('too_many_rows', `Más de ${String(maxRows)} filas`);
  return [{ name: 'CSV', kind: 'csv', rows }];
}
