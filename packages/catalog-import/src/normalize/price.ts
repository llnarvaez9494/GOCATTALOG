import { CURRENCY_CODES, type ImportWarning } from '@gocattalog/domain';

/**
 * "$1,249.00", "1.249,00 €", "USD 1249", "1,249 - 1,499" (rango → primer valor + aviso),
 * o un número de la celda. Devuelve null si no hay un monto válido.
 */
const SYMBOLS: readonly (readonly [RegExp, string])[] = [
  [/\bUSD\b|US\$/i, 'USD'],
  [/\bCAD\b|C\$|CA\$/i, 'CAD'],
  [/\bMXN\b|MX\$/i, 'MXN'],
  [/\bEUR\b|€/i, 'EUR'],
  [/\bGBP\b|£/i, 'GBP'],
];

export interface ParsedPrice {
  amount: number;
  currency: (typeof CURRENCY_CODES)[number] | null;
  warnings: ImportWarning[];
}

function parseNumber(raw: string, preferComma: boolean): number | null {
  const s = raw.replace(/[^\d.,]/g, '');
  if (!/\d/.test(s)) return null;
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  let normalized: string;
  if (lastDot >= 0 && lastComma >= 0) {
    // El último separador es el decimal.
    normalized = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (lastComma >= 0) {
    const decimals = s.length - lastComma - 1;
    const commas = s.split(',').length - 1;
    normalized = commas === 1 && decimals !== 3 ? s.replace(',', '.') : s.replace(/,/g, '');
  } else if (lastDot >= 0) {
    const decimals = s.length - lastDot - 1;
    const dots = s.split('.').length - 1;
    // "1.249" con € es mil doscientos; "12.50" es doce con cincuenta.
    normalized = dots > 1 || (decimals === 3 && preferComma) ? s.replace(/\./g, '') : s;
  } else normalized = s;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

export function parsePrice(cell: string | number | null | undefined): ParsedPrice | null {
  if (cell === null || cell === undefined) return null;
  const warnings: ImportWarning[] = [];
  if (typeof cell === 'number') {
    return cell > 0 && cell <= 10_000_000
      ? { amount: Math.round(cell * 100) / 100, currency: null, warnings }
      : null;
  }
  const text = cell.trim();
  if (!text) return null;
  const currency =
    SYMBOLS.find(([re]) => re.test(text))?.[1] ?? (text.includes('$') ? 'USD' : null);
  // Rango "1,249 - 1,499" / "1.249 a 1.499 €": se toma el primero.
  const parts = text.split(/\s+(?:-|–|to|a|à)\s+|\s*–\s*/);
  if (parts.length > 1) warnings.push('price_range');
  const amount = parseNumber(parts[0] ?? '', currency === 'EUR');
  if (amount === null || amount <= 0 || amount > 10_000_000) return null;
  return {
    amount: Math.round(amount * 100) / 100,
    currency: (CURRENCY_CODES as readonly string[]).includes(currency ?? '')
      ? (currency as ParsedPrice['currency'])
      : null,
    warnings,
  };
}
