import ExcelJS from 'exceljs';

import { ImportFailure } from '../failure';
import type { Sheet } from './types';

/** Valor de una celda de exceljs → texto (fórmulas: su resultado; rich text: el texto). */
export function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    const v = value as Record<string, unknown>;
    if (Array.isArray(v.richText)) {
      return (v.richText as { text?: unknown }[])
        .map((r) => (typeof r.text === 'string' ? r.text : ''))
        .join('')
        .trim();
    }
    if ('result' in v) return cellText(v.result);
    if (typeof v.text === 'string') return v.text.trim();
    if ('error' in v) return '';
  }
  return '';
}

export async function readXlsx(bytes: Uint8Array, maxRows: number): Promise<Sheet[]> {
  const wb = new ExcelJS.Workbook();
  try {
    // exceljs tipa load() con el Buffer de Node; un Uint8Array sirve igual.
    await wb.xlsx.load(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) as never);
  } catch (error) {
    throw new ImportFailure(
      'corrupt_file',
      `Excel ilegible: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const sheets: Sheet[] = [];
  let total = 0;
  for (const ws of wb.worksheets) {
    const rows: Sheet['rows'] = [];
    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      total += 1;
      if (total > maxRows) return;
      const cells: string[] = [];
      for (let c = 1; c <= row.cellCount; c += 1) cells.push(cellText(row.getCell(c).value));
      rows.push({ row: rowNumber, cells });
    });
    if (total > maxRows) {
      throw new ImportFailure('too_many_rows', `Más de ${String(maxRows)} filas`);
    }
    sheets.push({ name: ws.name.slice(0, 100), kind: 'sheet', rows });
  }
  return sheets;
}
