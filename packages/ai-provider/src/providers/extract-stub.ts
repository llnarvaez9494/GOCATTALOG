import type { RawProduct } from '@gocattalog/domain';

import type { ExtractionBackend, ExtractionInput, PdfPageText } from '../types';

/**
 * Extractor heurístico (sin red, determinista): lo usan los tests, el modo demo y cualquier
 * entorno sin key de un LLM. Entiende fichas técnicas con etiquetas ("SKU: …", "Price: …"),
 * en inglés, español o francés. Lo que no reconoce queda null (= pendiente), nunca inventado.
 */

/** Línea que abre un producto: "SKU: NB-1", "Model No. NB-1", "Código: NB-1"… */
const START =
  /^(?:SKU|Model(?:\s*(?:No\.?|Number|#))?|Item(?:\s*(?:No\.?|#))?|Part\s*(?:No\.?|#)|C[óo]digo|Modelo|R[ée]f[ée]rence|Mod[èe]le)\s*[:#]\s*([A-Za-z0-9][\w./-]*)\s*$/i;

type Field = Exclude<keyof RawProduct, 'page' | 'sku' | 'excerpt' | 'certifications'>;

const LABELS: readonly (readonly [RegExp, Field | 'certifications'])[] = [
  [/^(?:product(?:\s+name)?|name|nombre|nom(?:\s+du\s+produit)?)$/i, 'name'],
  [/^(?:category|categor[íi]a|cat[ée]gorie)$/i, 'category'],
  [/^(?:type|tipo)$/i, 'type'],
  [/^(?:collection|colecci[óo]n|series|serie)$/i, 'collection'],
  [/^(?:list\s+price|price|msrp|precio(?:\s+de\s+lista)?|prix)$/i, 'price'],
  [/^(?:currency|moneda|devise)$/i, 'currency'],
  [/^(?:dimensions?|dimensiones|medidas|size|overall\s+dimensions)$/i, 'dimensions'],
  [/^(?:materials?|materiales|mat[ée]riaux|finish(?:es)?|construction)$/i, 'materials'],
  [
    /^(?:certifications?|certificaciones|normes|standards|compliance|cumplimiento)$/i,
    'certifications',
  ],
  [/^(?:lead\s*time|tiempo\s+de\s+entrega|plazo\s+de\s+entrega|d[ée]lai)$/i, 'leadTime'],
  [/^(?:warranty|garant[íi]a|garantie)$/i, 'warranty'],
  [/^(?:country\s+of\s+origin|origin|pa[íi]s\s+de\s+origen|origine)$/i, 'countryOfOrigin'],
  [
    /^(?:weight\s+capacity|capacity|capacidad(?:\s+de\s+peso)?|charge\s+max(?:imale)?)$/i,
    'weightCapacity',
  ],
];

const LABELED = /^([A-Za-zÀ-ÿ. ]{2,40}?)\s*[:：]\s*(.+)$/;

function emptyRaw(page: number, sku: string): RawProduct {
  return {
    page,
    sku,
    name: null,
    category: null,
    type: null,
    collection: null,
    price: null,
    currency: null,
    dimensions: null,
    materials: null,
    certifications: [],
    leadTime: null,
    warranty: null,
    countryOfOrigin: null,
    weightCapacity: null,
    excerpt: null,
  };
}

const clip = (s: string, max: number) => (s.length > max ? s.slice(0, max) : s);

export function extractHeuristically(pages: readonly PdfPageText[]): RawProduct[] {
  const out: RawProduct[] = [];
  let current: RawProduct | null = null;
  let excerpt: string[] = [];
  let heading: string | null = null;

  const close = () => {
    if (current) {
      current.excerpt = clip(excerpt.join('\n'), 2000);
      out.push(current);
    }
    current = null;
    excerpt = [];
  };

  for (const { page, text } of pages) {
    for (const rawLine of text.split('\n')) {
      const line = rawLine.trim();
      if (!line) continue;
      const start = START.exec(line);
      if (start?.[1]) {
        close();
        current = emptyRaw(page, clip(start[1], 64));
        if (heading) current.name = clip(heading, 200);
        heading = null;
        excerpt = [line];
        continue;
      }
      const labeled = LABELED.exec(line);
      const label = labeled?.[1]?.trim() ?? '';
      const value = labeled?.[2]?.trim() ?? '';
      const field = labeled ? LABELS.find(([re]) => re.test(label))?.[1] : undefined;
      if (!field) {
        // Línea sin etiqueta conocida: posible título del próximo producto.
        heading = labeled ? null : line;
        if (current) excerpt.push(line);
        continue;
      }
      heading = null;
      if (!current) continue; // etiquetas sueltas fuera de un producto: no se asignan a nadie
      excerpt.push(line);
      if (field === 'certifications') {
        const parts = value
          .split(/[;,|•]/)
          .map((p) => p.trim())
          .filter(Boolean);
        current.certifications = [...current.certifications, ...parts]
          .slice(0, 20)
          .map((p) => clip(p, 160));
      } else {
        const max = field === 'materials' ? 500 : field === 'dimensions' ? 300 : 120;
        current[field] = clip(value, field === 'price' ? 60 : field === 'currency' ? 10 : max);
      }
    }
  }
  close();
  return out;
}

export function createHeuristicExtraction(): ExtractionBackend {
  return {
    name: 'heuristic',
    extractCatalog(input: ExtractionInput) {
      return Promise.resolve({ value: extractHeuristically(input.pages), costUsd: 0 });
    },
  };
}
