import { describe, expect, it } from 'vitest';

import {
  addPinInputSchema,
  createBoardInputSchema,
  masonryRowSpan,
  movePinOrder,
  movePinStep,
  publicBoardInputSchema,
  publicBoardSchema,
  reorderPinsInputSchema,
} from './boards';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const TOKEN = 'abcdefghijklmnopqrstuvwxyzABCD-_';

describe('esquemas de entrada de tableros', () => {
  it('crear: nombre obligatorio (1–120) y visibilidad explícita; sin claves extra', () => {
    expect(createBoardInputSchema.parse({ name: ' Oficina Lumen ', isPublic: true })).toEqual({
      name: 'Oficina Lumen',
      isPublic: true,
    });
    expect(createBoardInputSchema.safeParse({ name: '   ', isPublic: false }).success).toBe(false);
    expect(createBoardInputSchema.safeParse({ name: 'x' }).success).toBe(false);
    expect(
      createBoardInputSchema.safeParse({ name: 'x', isPublic: true, designerId: U1 }).success,
    ).toBe(false);
  });

  it('añadir pin: unión por tipo (producto, IA, imagen subida)', () => {
    expect(addPinInputSchema.parse({ type: 'product', boardId: U1, productId: U2 }).type).toBe(
      'product',
    );
    expect(
      addPinInputSchema.parse({ type: 'ai_generation', boardId: U1, renderId: U2, sectionId: null })
        .type,
    ).toBe('ai_generation');
    expect(addPinInputSchema.parse({ type: 'external_image', imageId: U2 }).type).toBe(
      'external_image',
    );
    // Un producto sin productId, o con campos de otro tipo, no pasa.
    expect(addPinInputSchema.safeParse({ type: 'product', boardId: U1 }).success).toBe(false);
    expect(
      addPinInputSchema.safeParse({ type: 'product', boardId: U1, productId: U2, renderId: U2 })
        .success,
    ).toBe(false);
    expect(addPinInputSchema.safeParse({ type: 'pinterest', boardId: U1 }).success).toBe(false);
  });

  it('reordenar: sin ids repetidos; token público con formato fijo', () => {
    expect(
      reorderPinsInputSchema.safeParse({ boardId: U1, sectionId: null, pinIds: [U1, U1] }).success,
    ).toBe(false);
    expect(publicBoardInputSchema.safeParse({ token: TOKEN }).success).toBe(true);
    expect(publicBoardInputSchema.safeParse({ token: 'corto' }).success).toBe(false);
    expect(publicBoardInputSchema.safeParse({ token: `${TOKEN.slice(1)}/` }).success).toBe(false);
  });
});

describe('orden de los pines', () => {
  const ids = ['a', 'b', 'c', 'd'];
  it('movePinOrder mueve a una posición (acotada a los bordes)', () => {
    expect(movePinOrder(ids, 'd', 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(movePinOrder(ids, 'a', 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(movePinOrder(ids, 'b', 99)).toEqual(['a', 'c', 'd', 'b']);
    expect(movePinOrder(ids, 'z', 0)).toEqual(ids);
  });
  it('movePinStep: ↑/↓ un paso, sin salir de los bordes', () => {
    expect(movePinStep(ids, 'c', -1)).toEqual(['a', 'c', 'b', 'd']);
    expect(movePinStep(ids, 'c', 1)).toEqual(['a', 'b', 'd', 'c']);
    expect(movePinStep(ids, 'a', -1)).toEqual(ids);
    expect(movePinStep(ids, 'd', 1)).toEqual(ids);
  });
});

describe('masonry', () => {
  const opts = { columnPx: 240, rowUnitPx: 8, gapPx: 16 };
  it('las imágenes altas ocupan más filas que las anchas; sin medidas = cuadrada', () => {
    const tall = masonryRowSpan(600, 900, opts);
    const wide = masonryRowSpan(900, 600, opts);
    const square = masonryRowSpan(null, null, opts);
    expect(tall).toBeGreaterThan(square);
    expect(square).toBeGreaterThan(wide);
    expect(masonryRowSpan(500, 500, opts)).toBe(square);
    // Proporciones extremas se acotan (una tira de 1×50 no rompe la cuadrícula).
    expect(masonryRowSpan(1, 50, opts)).toBe(masonryRowSpan(1, 3, opts));
  });
});

describe('vista pública', () => {
  it('descarta cualquier clave que no esté en el contrato (precios, notas, SKU…)', () => {
    const parsed = publicBoardSchema.parse({
      name: 'Tablero',
      description: null,
      price: 99,
      sections: [{ id: U1, name: 'Sillas', sortOrder: 0 }],
      pins: [
        {
          id: U2,
          sectionId: U1,
          type: 'product',
          title: 'Vela',
          imageUrl: '/a.jpg',
          width: null,
          height: null,
          likes: 0,
          likedByMe: false,
          basePrice: '1234.56',
          notes: 'margen 30%',
          sku: 'MS-VELA',
        },
      ],
    });
    expect(JSON.stringify(parsed)).not.toMatch(/price|1234|notes|margen|sku|sortOrder/i);
  });
});
