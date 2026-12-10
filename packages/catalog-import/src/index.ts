/**
 * @gocattalog/catalog-import — importación de catálogos (Prompt 08): Excel/CSV/PDF →
 * bandeja de propuestas. La IA (extracción de PDF) entra solo por @gocattalog/ai-provider.
 */
export { sniffImportFile, type SniffResult } from './sniff';
export { ImportFailure, isImportFailure } from './failure';
export type { ExtractedItem } from './extracted';
export { detectCertifications, type CertContext } from './normalize/certifications';
export { mapCategory } from './normalize/categories';
export { parsePrice } from './normalize/price';
export { parseDimensions } from './normalize/dimensions';
export { rawToProposal, type ProposalContext } from './normalize/to-proposal';
export { readXlsx } from './tabular/read-xlsx';
export { readCsv } from './tabular/read-csv';
export { extractTabular } from './tabular/extract';
export { detectHeader, fieldOfHeader, HEADER_SYNONYMS } from './tabular/headers';
export { readPdfPages } from './pdf/read-pdf';
export {
  markImportFailed,
  runCatalogImport,
  type CatalogImportJob,
  type ImportDeps,
} from './pipeline';
export { createImportDispatcher, importJobId, type ImportDispatcher } from './dispatcher';
export {
  cents,
  money2,
  sameName,
  heldStandards,
  isPriceJump,
  detectAnomalies,
  diffProposal,
  discontinuedCandidates,
  discontinuedDiff,
  isMassDiscontinue,
  snapshotToProposal,
  summarize,
  type ItemDiff,
} from './diff/compare';
export {
  loadSnapshotsBySku,
  loadActiveSnapshots,
  loadSnapshot,
  openQuoteCounts,
  isQuoted,
  recomputeItemDiff,
  type RecomputedDiff,
} from './diff/load';
