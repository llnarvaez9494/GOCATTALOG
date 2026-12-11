/**
 * Vista previa COM (Prompt 17): aplica la foto de la tela del diseñador sobre la foto del
 * producto, en el navegador. Las fotos de catálogo son de fondo blanco: el fondo (casi blanco,
 * sin color) se deja intacto; en el resto, el color de la tela (en mosaico) se multiplica por
 * la luminancia del producto, así se conservan sombras y volumen. Es una aproximación visual:
 * no separa tapizado de estructura.
 */

const LUMA = (r: number, g: number, b: number) => (0.299 * r + 0.587 * g + 0.114 * b) / 255;

/** Píxel de fondo: transparente o casi blanco y sin saturación. */
export function isBackground(r: number, g: number, b: number, a: number): boolean {
  if (a < 16) return true;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return LUMA(r, g, b) > 0.93 && max - min < 20;
}

/**
 * product: RGBA w×h; fabric: RGBA fw×fh (se repite en mosaico). Devuelve RGBA nuevo.
 * Sombreado: luminancia del producto normalizada (oscuros siguen oscuros, brillos se aclaran).
 */
export function applyFabric(
  product: Uint8ClampedArray,
  w: number,
  h: number,
  fabric: Uint8ClampedArray,
  fw: number,
  fh: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(product);
  if (fw <= 0 || fh <= 0) return out;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const r = product[i] ?? 0;
      const g = product[i + 1] ?? 0;
      const b = product[i + 2] ?? 0;
      const a = product[i + 3] ?? 0;
      if (isBackground(r, g, b, a)) continue;
      const j = ((y % fh) * fw + (x % fw)) * 4;
      // 0,35 → piso de sombra (nunca negro puro); ×1,6 → el gris medio de la foto ≈ tela real.
      const shade = Math.min(1.25, 0.35 + LUMA(r, g, b) * 1.6);
      out[i] = (fabric[j] ?? 0) * shade;
      out[i + 1] = (fabric[j + 1] ?? 0) * shade;
      out[i + 2] = (fabric[j + 2] ?? 0) * shade;
    }
  }
  return out;
}
