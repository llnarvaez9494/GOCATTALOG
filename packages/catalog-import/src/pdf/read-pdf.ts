import type { PdfPageText } from '@gocattalog/ai-provider';
import { extractTextItems, getDocumentProxy } from 'unpdf';

import { ImportFailure } from '../failure';

const errorName = (e: unknown) => (e instanceof Error ? e.name : '');
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Texto de cada página del PDF, reconstruido en líneas (ítems agrupados por altura y
 * ordenados de izquierda a derecha). Un PDF corrupto o cifrado es una falla del archivo;
 * un PDF escaneado (sin texto) también: OCR no está en el alcance.
 */
export async function readPdfPages(
  bytes: Uint8Array,
  options: { maxPages: number },
): Promise<PdfPageText[]> {
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    // pdf.js puede quedarse con el buffer: se le pasa una copia.
    pdf = await getDocumentProxy(new Uint8Array(bytes));
  } catch (error) {
    if (errorName(error) === 'PasswordException') {
      throw new ImportFailure('encrypted_pdf', 'El PDF está protegido con contraseña');
    }
    throw new ImportFailure('corrupt_file', `PDF ilegible: ${errorText(error)}`);
  }
  try {
    const count = Math.min(pdf.numPages, options.maxPages);
    const pages = Array.from({ length: count }, (_, i) => i + 1);
    let items: Awaited<ReturnType<typeof extractTextItems>>['items'];
    try {
      ({ items } = await extractTextItems(pdf, { pages }));
    } catch (error) {
      throw new ImportFailure('corrupt_file', `PDF ilegible: ${errorText(error)}`);
    }
    const out: PdfPageText[] = items.map((pageItems, i) => {
      const lines = new Map<number, { x: number; str: string }[]>();
      for (const it of pageItems) {
        if (!it.str.trim()) continue;
        const y = Math.round(it.y / 2) * 2; // tolerancia de 2 pt para la misma línea
        const line = lines.get(y) ?? [];
        line.push({ x: it.x, str: it.str });
        lines.set(y, line);
      }
      const text = [...lines.entries()]
        .sort((a, b) => b[0] - a[0])
        .map(([, parts]) =>
          parts
            .sort((a, b) => a.x - b.x)
            .map((p) => p.str)
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim(),
        )
        .filter(Boolean)
        .join('\n');
      return { page: pages[i] ?? i + 1, text };
    });
    const total = out.reduce((n, p) => n + p.text.replace(/\s/g, '').length, 0);
    if (total < 20) {
      throw new ImportFailure('no_text', 'El PDF no tiene texto seleccionable (¿es un escaneo?)');
    }
    return out;
  } finally {
    // Libera la memoria del documento (el tipo publicado por unpdf no expone destroy).
    await (pdf as unknown as { destroy?: () => Promise<void> }).destroy?.().catch(() => undefined);
  }
}
