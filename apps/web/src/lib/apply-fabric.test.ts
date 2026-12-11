import { describe, expect, it } from 'vitest';

import { applyFabric, isBackground } from './apply-fabric';

describe('applyFabric', () => {
  it('el fondo blanco queda intacto; el producto toma el color de la tela con su sombreado', () => {
    // 2×1: fondo blanco + píxel gris del producto.
    const product = new Uint8ClampedArray([255, 255, 255, 255, 128, 128, 128, 255]);
    const fabric = new Uint8ClampedArray([200, 40, 40, 255]); // tela roja 1×1
    const out = applyFabric(product, 2, 1, fabric, 1, 1);
    expect([...out.slice(0, 4)]).toEqual([255, 255, 255, 255]);
    const [r, g, b] = [...out.slice(4, 7)];
    expect(r).toBeGreaterThan(150);
    expect(g).toBeLessThan(60);
    expect(b).toBeLessThan(60);
  });

  it('un oscuro sigue más oscuro que un claro (se conserva el volumen)', () => {
    const product = new Uint8ClampedArray([40, 40, 40, 255, 180, 180, 180, 255]);
    const fabric = new Uint8ClampedArray([100, 150, 200, 255]);
    const out = applyFabric(product, 2, 1, fabric, 1, 1);
    expect(out[0] ?? 0).toBeLessThan(out[4] ?? 0);
  });

  it('detecta fondo transparente o casi blanco', () => {
    expect(isBackground(250, 250, 248, 255)).toBe(true);
    expect(isBackground(0, 0, 0, 0)).toBe(true);
    expect(isBackground(250, 200, 200, 255)).toBe(false);
    expect(isBackground(120, 120, 120, 255)).toBe(false);
  });
});
