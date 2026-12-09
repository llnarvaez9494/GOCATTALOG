import type { RawProduct, SourceRef } from '@gocattalog/domain';

/** Un producto leído de la fuente, antes de normalizarlo. */
export interface ExtractedItem {
  sourceRef: SourceRef;
  /** Texto de origen tal cual (encabezado: valor, o las líneas del PDF). */
  excerpt: string | null;
  raw: RawProduct;
  imageUrl?: string | null;
}
