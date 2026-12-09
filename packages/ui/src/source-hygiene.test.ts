// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * Reglas no negociables del design system, verificadas sobre el código fuente:
 *  1. Cero colores hex: los componentes solo usan tokens CSS.
 *  2. Cero textos visibles escritos a mano en JSX: todo pasa por next-intl.
 */
const ROOT = fileURLToPath(new URL('.', import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name: string) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'test' ? [] : sourceFiles(path);
    return /\.(tsx?|css)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

const files = sourceFiles(ROOT);

const HEX = /#[0-9a-fA-F]{3,8}\b/g;

describe('higiene del código fuente de @gocattalog/ui', () => {
  it('hay archivos que revisar', () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it('cero colores hex en componentes, tema y estilos', () => {
    const hits = files.flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(HEX)].map((m) => `${relative(ROOT, file)}: ${m[0]}`),
    );
    expect(hits).toEqual([]);
  });

  it('cero textos visibles hardcodeados en JSX (texto entre etiquetas y atributos de texto)', () => {
    const hits: string[] = [];
    for (const file of files.filter((f) => f.endsWith('.tsx'))) {
      const source = readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '')
        .replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
      // Texto JSX: algo con letras entre `>` y `<` que no sea una expresión. El `<` siguiente
      // debe cerrar una etiqueta o venir tras un espacio: así no cuentan genéricos de TS
      // pegados al identificador (`Promise<T>`, `VariantProps<typeof x>`).
      for (const m of source.matchAll(/>\s*([^<>{}()=;]*\p{L}[^<>{}()=;]*?)(?:\s*<\/|\s+<)/gu)) {
        hits.push(`${relative(ROOT, file)}: >${m[1]}<`);
      }
      for (const m of source.matchAll(
        /\b(aria-label|placeholder|title|alt|label)="([^"]*\p{L}[^"]*)"/gu,
      )) {
        hits.push(`${relative(ROOT, file)}: ${m[1]}="${m[2]}"`);
      }
    }
    expect(hits).toEqual([]);
  });
});
