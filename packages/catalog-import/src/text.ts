/** Etiqueta comparable: minúsculas, sin acentos, solo letras/números separados por un espacio. */
export function normalizeLabel(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Texto de un CSV: quita el BOM; UTF-8 estricto y, si no lo es, Windows-1252 (Excel en español). */
export function decodeText(bytes: Uint8Array): string {
  const body =
    bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    return new TextDecoder('windows-1252').decode(body);
  }
}

/** Unifica guiones tipográficos y espacios raros. */
export const unifyDashes = (s: string) =>
  s.replace(/[\u2010-\u2015\u2212]/g, '-').replace(/[\u00a0\u2007\u202f]/g, ' ');

export const clip = (s: string, max: number) => (s.length > max ? s.slice(0, max) : s);
