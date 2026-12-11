import { describe, expect, it } from 'vitest';

import {
  FREE_REGENERATIONS_PER_SESSION,
  paddedBox,
  regenerationsRemaining,
  replacePromptContext,
  replaceStartInputSchema,
} from './finder-replace';

describe('finder replace', () => {
  it('la caja con margen no se sale de la foto', () => {
    expect(paddedBox({ x: 0.01, y: 0.5, width: 0.2, height: 0.49 })).toEqual({
      x: 0,
      y: 0.47,
      width: 0.24,
      height: 0.53,
    });
  });

  it('Free: 3 regeneraciones por sesión; Premium sin tope', () => {
    expect(FREE_REGENERATIONS_PER_SESSION).toBe(3);
    expect(regenerationsRemaining(false, 0)).toBe(3);
    expect(regenerationsRemaining(false, 3)).toBe(0);
    expect(regenerationsRemaining(false, 9)).toBe(0);
    expect(regenerationsRemaining(true, 9)).toBeNull();
  });

  it('el contexto de perspectiva lleva posición, tamaño relativo y medidas reales', () => {
    const text = replacePromptContext({
      objectLabel: 'task chair',
      box: { x: 0.1, y: 0.4, width: 0.2, height: 0.45 },
      productName: 'Vela Mesh Task Chair',
      dimensions: { widthIn: 27, depthIn: 26, heightIn: { min: 38, max: 43 }, seatHeightIn: null },
    });
    expect(text).toContain('20% of the photo width and 45% of its height');
    expect(text).toContain('85% from the top');
    expect(text).toContain('"Vela Mesh Task Chair"');
    expect(text).toContain('27 in wide x 26 in deep x 38-43 in high');
    expect(text).toContain('Leave everything outside the mask untouched');
    expect(
      replacePromptContext({
        objectLabel: 'chair',
        box: { x: 0, y: 0, width: 1, height: 1 },
        productName: 'X',
        dimensions: null,
      }),
    ).not.toContain('Real size');
  });

  it('la entrada solo acepta ids (nunca una URL de imagen del cliente)', () => {
    const ok = {
      photoId: '11111111-1111-4111-8111-111111111111',
      objectId: 'ai-1',
      productId: '22222222-2222-4222-8222-222222222222',
    };
    expect(replaceStartInputSchema.safeParse(ok).success).toBe(true);
    expect(
      replaceStartInputSchema.safeParse({ ...ok, productImageUrl: 'https://evil.test/x.png' })
        .success,
    ).toBe(false);
    expect(replaceStartInputSchema.safeParse({ ...ok, productId: 'not-a-uuid' }).success).toBe(
      false,
    );
  });
});
