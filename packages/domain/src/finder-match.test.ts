import { describe, expect, it } from 'vitest';

import {
  availabilityTier,
  cosineSimilarity,
  effectiveLeadTimeWeeks,
  IMAGE_EMBEDDING_DIMENSIONS,
  matchFiltersSchema,
  rerankMatches,
  stubImageEmbedding,
  type MatchCandidate,
} from './finder-match';

const c = (
  productId: string,
  similarity: number,
  availability: MatchCandidate['availability'],
  leadTimeWeeks: number | null,
  quickship = false,
): MatchCandidate => ({ productId, similarity, availability, leadTimeWeeks, quickship });

describe('rerankMatches', () => {
  it('In Stock antes que Made to Order si la similitud es marginalmente menor', () => {
    const out = rerankMatches([
      c('mto', 0.91, 'made_to_order', 6),
      c('stock', 0.895, 'in_stock', 2),
    ]);
    expect(out.map((x) => x.productId)).toEqual(['stock', 'mto']);
  });
  it('la similitud manda cuando la diferencia supera la banda', () => {
    const out = rerankMatches([c('mto', 0.95, 'made_to_order', 6), c('stock', 0.8, 'in_stock', 1)]);
    expect(out.map((x) => x.productId)).toEqual(['mto', 'stock']);
  });
  it('orden de disponibilidad: In Stock > Quick-ship > Made to Order; luego plazo', () => {
    const out = rerankMatches([
      c('mto-long', 0.9, 'made_to_order', 10),
      c('mto-short', 0.9, 'made_to_order', 4),
      c('qs', 0.9, 'made_to_order', 1, true),
      c('stock', 0.9, 'in_stock', 2),
    ]);
    expect(out.map((x) => x.productId)).toEqual(['stock', 'qs', 'mto-short', 'mto-long']);
  });
  it('las bandas se anclan al líder (no se encadenan) y el plazo null va al final', () => {
    const out = rerankMatches([
      c('a', 0.9, 'made_to_order', 5),
      c('b', 0.88, 'made_to_order', null),
      c('c', 0.86, 'in_stock', 1), // fuera de la banda de "a" (0,87)
    ]);
    expect(out.map((x) => x.productId)).toEqual(['a', 'b', 'c']);
  });
});

describe('disponibilidad y plazo', () => {
  it('tiers y plazo efectivo', () => {
    expect(availabilityTier({ availability: 'in_stock', quickship: true })).toBe(0);
    expect(availabilityTier({ availability: 'made_to_order', quickship: true })).toBe(1);
    expect(availabilityTier({ availability: 'made_to_order', quickship: false })).toBe(2);
    expect(availabilityTier({ availability: 'backorder', quickship: false })).toBe(3);
    expect(effectiveLeadTimeWeeks({ leadTimeWeeks: 6, quickship: true, quickshipDays: 10 })).toBe(
      2,
    );
    expect(effectiveLeadTimeWeeks({ leadTimeWeeks: 6, quickship: false, quickshipDays: 10 })).toBe(
      6,
    );
  });
});

describe('stubImageEmbedding', () => {
  it('unitario, de 1024 dimensiones y determinista', () => {
    const v = stubImageEmbedding('x');
    expect(v).toHaveLength(IMAGE_EMBEDDING_DIMENSIONS);
    expect(Math.hypot(...v)).toBeCloseTo(1, 6);
    expect(stubImageEmbedding('x')).toEqual(v);
  });
  it('variantes con el mismo ancla quedan casi idénticas; claves distintas se reparten', () => {
    const a = stubImageEmbedding('sku/variant-1', 'sku');
    const b = stubImageEmbedding('sku/variant-2', 'sku');
    expect(cosineSimilarity(a, b)).toBeGreaterThan(0.97);
    const sims = Array.from({ length: 20 }, (_, i) =>
      cosineSimilarity(stubImageEmbedding(`q${String(i)}`), stubImageEmbedding('p')),
    );
    expect(Math.min(...sims)).toBeLessThan(Math.max(...sims) - 0.05);
  });
});

describe('matchFiltersSchema', () => {
  it('rechaza claves desconocidas', () => {
    expect(matchFiltersSchema.safeParse({ baaTaa: true }).success).toBe(true);
    expect(matchFiltersSchema.safeParse({ color: 'red' }).success).toBe(false);
  });
});
