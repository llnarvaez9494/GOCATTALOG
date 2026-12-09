import {
  ADDON_TYPE_CODES,
  ASSET_STATUS_CODES,
  ASSET_TYPE_CODES,
  PRODUCT_STATUS_CODES,
  AVAILABILITY_CODES,
  CERTIFICATION_CODES,
  CERTIFICATION_STATUS_CODES,
  LOCALES,
  OFFICE_CATEGORY_CODES,
  STOCK_STATUS_CODES,
} from '@gocattalog/domain';
import { describe, expect, it } from 'vitest';

import { MESSAGES } from './config';

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') out[path] = value;
    else Object.assign(out, flatten(value, path));
  }
  return out;
}

const flat = Object.fromEntries(
  LOCALES.map((locale) => [locale, flatten(MESSAGES[locale] as unknown as Tree)]),
) as Record<(typeof LOCALES)[number], Record<string, string>>;

/** Argumentos ICU de primer nivel: {name}, {count, plural, …}. */
const argsOf = (message: string) =>
  [...message.matchAll(/\{\s*([a-zA-Z_]+)\s*[,}]/g)].map((m) => m[1]).sort();

describe('catálogos de mensajes en / fr / es', () => {
  it('los tres idiomas tienen exactamente las mismas claves', () => {
    const keys = Object.keys(flat.en).sort();
    expect(Object.keys(flat.fr).sort()).toEqual(keys);
    expect(Object.keys(flat.es).sort()).toEqual(keys);
  });

  it('ningún mensaje está vacío y los argumentos coinciden entre idiomas', () => {
    for (const [key, english] of Object.entries(flat.en)) {
      for (const locale of LOCALES) {
        const message = flat[locale][key] ?? '';
        expect(message.trim(), `${locale}:${key}`).not.toBe('');
        expect(argsOf(message), `${locale}:${key}`).toEqual(argsOf(english));
      }
    }
  });

  it.each([
    ['officeCategory', OFFICE_CATEGORY_CODES],
    ['certification', CERTIFICATION_CODES],
    ['certificationStatus', CERTIFICATION_STATUS_CODES],
    ['availability', AVAILABILITY_CODES],
    ['stockStatus', STOCK_STATUS_CODES],
    ['addon', ADDON_TYPE_CODES],
    ['assetType', ASSET_TYPE_CODES],
    ['productStatus', PRODUCT_STATUS_CODES],
    ['assetStatus', ASSET_STATUS_CODES],
  ] as const)('%s: todos los códigos traducidos en los tres idiomas', (namespace, codes) => {
    for (const locale of LOCALES) {
      for (const code of codes) {
        expect(flat[locale][`${namespace}.${code}`], `${locale}:${namespace}.${code}`).toBeTruthy();
      }
    }
  });

  it('los estados de disponibilidad se traducen de verdad (no son el texto en inglés)', () => {
    expect(flat.fr['stockStatus.made_to_order']).not.toBe(flat.en['stockStatus.made_to_order']);
    expect(flat.es['stockStatus.quick_ship']).not.toBe(flat.en['stockStatus.quick_ship']);
  });
});
