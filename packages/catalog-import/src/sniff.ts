import type { ImportFileKind } from '@gocattalog/domain';

const CONTENT_TYPES: Record<ImportFileKind, string> = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
};

export type SniffResult =
  | { kind: ImportFileKind; contentType: string; ext: ImportFileKind }
  | { error: 'UNSUPPORTED_TYPE' | 'LEGACY_XLS' };

const startsWith = (bytes: Uint8Array, sig: readonly number[]) =>
  sig.every((b, i) => bytes[i] === b);

const ascii = (bytes: Uint8Array, max: number) =>
  String.fromCharCode(...bytes.subarray(0, Math.min(bytes.length, max)));

/**
 * El tipo sale de los BYTES (no del Content-Type que manda el navegador): PDF por su firma,
 * xlsx = ZIP de Office Open XML, csv = texto sin bytes nulos. El .xls viejo (OLE2) se
 * rechaza con un mensaje propio ("guárdelo como .xlsx").
 */
export function sniffImportFile(bytes: Uint8Array, fileName: string): SniffResult {
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    return { kind: 'pdf', contentType: CONTENT_TYPES.pdf, ext: 'pdf' };
  }
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    return { error: 'LEGACY_XLS' };
  }
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    const head = ascii(bytes, 64 * 1024);
    if (ext === 'xlsx' && (head.includes('[Content_Types].xml') || head.includes('xl/'))) {
      return { kind: 'xlsx', contentType: CONTENT_TYPES.xlsx, ext: 'xlsx' };
    }
    return { error: 'UNSUPPORTED_TYPE' };
  }
  if (ext === 'csv' || ext === 'txt') {
    const head = bytes.subarray(0, 64 * 1024);
    if (head.length > 0 && !head.includes(0)) {
      return { kind: 'csv', contentType: CONTENT_TYPES.csv, ext: 'csv' };
    }
  }
  return { error: 'UNSUPPORTED_TYPE' };
}
