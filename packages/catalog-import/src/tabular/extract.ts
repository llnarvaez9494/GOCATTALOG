import type { RawProduct } from '@gocattalog/domain';

import type { ExtractedItem } from '../extracted';
import { ImportFailure } from '../failure';
import { mapCategory } from '../normalize/categories';
import { clip, normalizeLabel } from '../text';
import { detectHeader, type TabularField } from './headers';
import type { Sheet } from './types';

const unitOf = (header: string) => {
  const n = normalizeLabel(header);
  return /\bmm\b/.test(n) ? ' mm' : /\bcm\b/.test(n) ? ' cm' : '';
};

/**
 * Hojas → productos. Reglas:
 * - se usan todas las hojas con encabezado reconocible; si ninguna lo tiene → unrecognized_columns;
 * - una fila con una sola celda que nombra una categoría ("Seating") es un título de sección
 *   y da contexto de categoría a las filas siguientes;
 * - filas sin SKU ni nombre se saltan; columnas de ancho/fondo/alto se unen en una medida.
 */
export function extractTabular(sheets: readonly Sheet[]): ExtractedItem[] {
  const items: ExtractedItem[] = [];
  let anyHeader = false;
  for (const sheet of sheets) {
    const header = detectHeader(sheet);
    if (!header) continue;
    anyHeader = true;
    const headerCells = sheet.rows[header.index]?.cells ?? [];
    let section: string | null = null;
    for (const r of sheet.rows.slice(header.index + 1)) {
      const filled = r.cells.filter(Boolean);
      if (filled.length === 0) continue;
      if (filled.length === 1 && filled[0] && mapCategory(filled[0])) {
        section = filled[0];
        continue;
      }
      const get = (field: TabularField): string | null => {
        for (const [col, f] of header.map) if (f === field) return r.cells[col]?.trim() || null;
        return null;
      };
      const unitFor = (field: TabularField) => {
        for (const [col, f] of header.map) if (f === field) return unitOf(headerCells[col] ?? '');
        return '';
      };
      const g = (field: TabularField, max: number) => {
        const v = get(field);
        return v ? clip(v, max) : null;
      };
      const sku = get('sku');
      const name = get('name');
      if (!sku && !name) continue;

      let dimensions = get('dimensions');
      if (!dimensions) {
        const parts = (
          [
            ['W', 'width'],
            ['D', 'depth'],
            ['H', 'height'],
            ['SH', 'seatHeight'],
          ] as const
        )
          .map(([label, field]) => {
            const v = get(field);
            return v ? `${label} ${v}${unitFor(field)}` : null;
          })
          .filter((p): p is string => p !== null);
        if (parts.length > 0) dimensions = parts.join(' x ');
      }
      const certs = get('certifications');
      const raw: RawProduct = {
        page: 1,
        sku: sku ? clip(sku, 64) : null,
        name: name ? clip(name, 200) : null,
        category: clip(get('category') ?? section ?? '', 120) || null,
        type: g('type', 120),
        collection: g('collection', 120),
        price: g('price', 60),
        currency: g('currency', 10),
        dimensions: dimensions ? clip(dimensions, 300) : null,
        materials: g('materials', 500),
        certifications: certs
          ? certs
              .split(/\s*[;,|\n]\s*/)
              .map((c) => clip(c.trim(), 160))
              .filter(Boolean)
              .slice(0, 20)
          : [],
        leadTime: g('leadTime', 60),
        warranty: g('warranty', 60),
        countryOfOrigin: g('country', 60),
        weightCapacity: g('weightCapacity', 60),
        excerpt: null,
      };
      const excerpt = clip(
        headerCells
          .map((h, col) =>
            r.cells[col] ? `${h || `#${String(col + 1)}`}: ${r.cells[col] ?? ''}` : '',
          )
          .filter(Boolean)
          .join(' | '),
        2000,
      );
      items.push({
        sourceRef:
          sheet.kind === 'csv'
            ? { kind: 'csv', row: r.row }
            : { kind: 'sheet', sheet: sheet.name, row: r.row },
        excerpt: excerpt || null,
        raw,
        imageUrl: get('image'),
      });
    }
  }
  if (!anyHeader) {
    throw new ImportFailure(
      'unrecognized_columns',
      'No se encontró una fila de encabezados con SKU o nombre y al menos otra columna conocida',
    );
  }
  return items;
}
