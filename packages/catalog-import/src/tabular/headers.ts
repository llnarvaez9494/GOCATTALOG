import { normalizeLabel } from '../text';
import type { Sheet } from './types';

export const TABULAR_FIELDS = [
  'sku',
  'name',
  'category',
  'type',
  'collection',
  'price',
  'currency',
  'dimensions',
  'width',
  'depth',
  'height',
  'seatHeight',
  'materials',
  'certifications',
  'leadTime',
  'warranty',
  'country',
  'weightCapacity',
  'image',
] as const;
export type TabularField = (typeof TABULAR_FIELDS)[number];

/** Encabezados conocidos (normalizados: minúsculas, sin acentos ni signos), EN/ES/FR. */
export const HEADER_SYNONYMS: Record<TabularField, readonly string[]> = {
  sku: [
    'sku',
    'item',
    'item number',
    'item no',
    'model',
    'model number',
    'model no',
    'part number',
    'part no',
    'codigo',
    'codigo de producto',
    'clave',
    'referencia',
    'ref',
    'reference',
    'article',
    'code produit',
    'code',
    'product code',
    'style number',
  ],
  name: [
    'name',
    'product name',
    'product',
    'nombre',
    'nombre del producto',
    'producto',
    'nom',
    'nom du produit',
    'produit',
    'designation',
    'title',
    'description',
    'descripcion',
  ],
  category: [
    'category',
    'product category',
    'categoria',
    'categorie',
    'family',
    'familia',
    'famille',
    'office category',
  ],
  type: ['type', 'tipo', 'product type', 'subcategory', 'subcategoria', 'sous categorie'],
  collection: [
    'collection',
    'coleccion',
    'series',
    'serie',
    'line',
    'linea',
    'gamme',
    'product line',
  ],
  price: [
    'price',
    'list price',
    'msrp',
    'unit price',
    'base price',
    'list',
    'precio',
    'precio de lista',
    'precio lista',
    'precio unitario',
    'precio base',
    'prix',
    'prix catalogue',
    'prix unitaire',
    'tarif',
  ],
  currency: ['currency', 'moneda', 'divisa', 'devise'],
  dimensions: [
    'dimensions',
    'dimension',
    'dimensiones',
    'medidas',
    'size',
    'overall dimensions',
    'w x d x h',
    'wxdxh',
  ],
  width: ['width', 'w', 'ancho', 'largeur'],
  depth: ['depth', 'd', 'fondo', 'profundidad', 'profondeur'],
  height: ['height', 'h', 'alto', 'altura', 'hauteur'],
  seatHeight: [
    'seat height',
    'altura de asiento',
    'altura del asiento',
    'hauteur d assise',
    'hauteur assise',
  ],
  materials: [
    'materials',
    'material',
    'materiales',
    'materiaux',
    'finish',
    'finishes',
    'acabado',
    'acabados',
    'finition',
  ],
  certifications: [
    'certifications',
    'certification',
    'certificaciones',
    'certificacion',
    'certificados',
    'standards',
    'normes',
    'compliance',
    'normas',
  ],
  leadTime: [
    'lead time',
    'leadtime',
    'lead time weeks',
    'tiempo de entrega',
    'plazo de entrega',
    'entrega',
    'delai',
    'delai de livraison',
  ],
  warranty: ['warranty', 'warranty years', 'garantia', 'garantie'],
  country: [
    'country of origin',
    'origin',
    'pais de origen',
    'origen',
    'pays d origine',
    'origine',
    'made in',
  ],
  weightCapacity: [
    'weight capacity',
    'capacity',
    'capacidad',
    'capacidad de peso',
    'charge maximale',
    'max load',
  ],
  image: ['image', 'image url', 'photo', 'photo url', 'imagen', 'url imagen', 'foto', 'picture'],
};

/** Campo de un encabezado: gana el sinónimo más largo (así "seat height" no cae en "height"). */
export interface HeaderHit {
  field: TabularField;
  /** Para elegir el campo de un encabezado: exacto y más largo gana. */
  score: number;
  /** Para elegir entre dos columnas del mismo campo: el sinónimo más preferido gana. */
  rank: number;
}

export function fieldOfHeader(header: string): HeaderHit | null {
  const n = normalizeLabel(header);
  if (!n) return null;
  let best: HeaderHit | null = null;
  for (const field of TABULAR_FIELDS) {
    for (const [i, syn] of HEADER_SYNONYMS[field].entries()) {
      const exact = n === syn;
      // Contención por palabras completas, solo para sinónimos con cuerpo ("price usd" ⊃ "price").
      const contains = syn.length >= 4 && ` ${n} `.includes(` ${syn} `);
      if (!exact && !contains) continue;
      const score = (exact ? 1000 : 0) + syn.length;
      if (!best || score > best.score) best = { field, score, rank: i + (exact ? 0 : 100) };
    }
  }
  return best;
}

export interface DetectedHeader {
  index: number;
  /** Columna (0-based) → campo. */
  map: Map<number, TabularField>;
}

/** Busca la fila de encabezados en las primeras 20 filas: ≥2 columnas reconocidas y SKU o nombre. */
export function detectHeader(sheet: Sheet): DetectedHeader | null {
  let best: (DetectedHeader & { count: number }) | null = null;
  for (const [index, r] of sheet.rows.slice(0, 20).entries()) {
    const chosen = new Map<TabularField, { col: number; rank: number }>();
    r.cells.forEach((cell, col) => {
      const hit = fieldOfHeader(cell);
      if (!hit) return;
      const prev = chosen.get(hit.field);
      if (!prev || hit.rank < prev.rank) chosen.set(hit.field, { col, rank: hit.rank });
    });
    if (chosen.size < 2 || !(chosen.has('sku') || chosen.has('name'))) continue;
    if (best && chosen.size <= best.count) continue;
    const map = new Map<number, TabularField>();
    for (const [field, { col }] of chosen) map.set(col, field);
    best = { index, map, count: chosen.size };
  }
  if (!best) return null;
  const { index, map } = best;
  return { index, map };
}
