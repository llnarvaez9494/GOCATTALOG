import { normalizeLabel } from '../text';

const firstNumbers = (s: string) =>
  [...s.matchAll(/(\d+(?:[.,]\d+)?)/g)].map((m) => Number((m[1] ?? '').replace(',', '.')));

/** "6-8 weeks" → 8 (el máximo prometido); "10 days" → 2; "6 semanas" → 6. */
export function parseLeadTimeWeeks(text: string | null | undefined): number | null {
  if (!text) return null;
  const n = normalizeLabel(text);
  const nums = firstNumbers(n);
  if (nums.length === 0) return null;
  const max = Math.max(...nums.slice(0, 2));
  const weeks = /\b(day|days|dia|dias|jour|jours|business days)\b/.test(n)
    ? Math.ceil(max / 7)
    : /\b(month|months|mes|meses|mois)\b/.test(n)
      ? Math.round(max * 4.33)
      : max;
  const w = Math.round(weeks);
  return w >= 0 && w <= 104 ? w : null;
}

/** "10 years", "Garantía 5 años", "12-year" → años. "Lifetime" no es un número: pendiente. */
export function parseWarrantyYears(text: string | null | undefined): number | null {
  if (!text) return null;
  const nums = firstNumbers(normalizeLabel(text));
  const n = nums[0];
  return n !== undefined && Number.isInteger(n) && n >= 0 && n <= 99 ? n : null;
}

const COUNTRIES: readonly (readonly [RegExp, string])[] = [
  [/\b(usa|us|u s a|united states(?: of america)?|estados unidos|etats unis|america)\b/, 'US'],
  [/\b(mexico|mx)\b/, 'MX'],
  [/\b(canada|ca)\b/, 'CA'],
  [/\b(china|cn|prc)\b/, 'CN'],
  [/\b(taiwan|tw)\b/, 'TW'],
  [/\b(vietnam|viet nam|vn)\b/, 'VN'],
  [/\b(italy|italia|italie|it)\b/, 'IT'],
  [/\b(germany|alemania|allemagne|deutschland|de)\b/, 'DE'],
  [/\b(spain|espana|espagne|es)\b/, 'ES'],
  [/\b(france|francia|fr)\b/, 'FR'],
  [/\b(united kingdom|uk|reino unido|royaume uni|gb)\b/, 'GB'],
  [/\b(denmark|dinamarca|danemark|dk)\b/, 'DK'],
  [/\b(sweden|suecia|suede|se)\b/, 'SE'],
  [/\b(poland|polonia|pologne|pl)\b/, 'PL'],
  [/\b(malaysia|malasia|my)\b/, 'MY'],
  [/\b(india)\b/, 'IN'],
];

/** "Made in USA" → US. Solo países conocidos; el resto queda pendiente. */
export function parseCountry(text: string | null | undefined): string | null {
  if (!text) return null;
  const n = normalizeLabel(text).replace(/^(made in|hecho en|fabrique en|fabricado en)\s+/, '');
  if (!n) return null;
  return COUNTRIES.find(([re]) => re.test(n))?.[1] ?? null;
}

/** "300 lbs" → 300; "136 kg" → 300 lb. */
export function parseWeightCapacityLbs(text: string | null | undefined): number | null {
  if (!text) return null;
  const n = normalizeLabel(text);
  const value = firstNumbers(n)[0];
  if (value === undefined) return null;
  const lbs = /\b(kg|kgs|kilo\w*)\b/.test(n) ? value * 2.20462 : value;
  const r = Math.round(lbs);
  return r >= 1 && r <= 10_000 ? r : null;
}

/** "Frame: aluminum; Seat: mesh" → { frame: 'aluminum', seat: 'mesh' }; si no, { material: … }. */
export function parseMaterials(text: string | null | undefined): Record<string, string> | null {
  if (!text?.trim()) return null;
  const out: Record<string, string> = {};
  const pieces = text.split(/\s*[;|\n]\s*/).filter(Boolean);
  for (const piece of pieces) {
    const m = /^([^:]{1,40}):\s*(.+)$/.exec(piece);
    if (!m?.[1] || !m[2]) continue;
    const key = m[1].trim().slice(0, 40);
    if (key && Object.keys(out).length < 12) out[key] = m[2].trim().slice(0, 120);
  }
  if (Object.keys(out).length > 0) return out;
  return { material: text.trim().slice(0, 120) };
}
