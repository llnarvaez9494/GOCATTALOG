import type { CertificationCode, DetectedCertification, ImportWarning } from '@gocattalog/domain';

import { unifyDashes } from '../text';

/**
 * Detección de certificaciones en texto → códigos de `certification_standards`. Reglas fijas
 * (la tabla del reporte sale de certifications.test.ts):
 * - BIFMA con número (X5.1, X5.5, X5.9, X7.1) → ese estándar; otro número (X5.4…) → sin código.
 * - BIFMA sin número → se infiere por la categoría (asientos X5.1, escritorios/mesas X5.5,
 *   almacenamiento X5.9); si la categoría no alcanza, queda "ambigua" para que decida el usuario.
 * - LEVEL n: en un campo de certificaciones (o junto a BIFMA/certified) sin importar mayúsculas;
 *   en texto libre solo "LEVEL" en mayúsculas ("Level 2 adjustable arms" no es una certificación).
 * - GREENGUARD Gold / Children & Schools → GREENGUARD_GOLD; GREENGUARD → GREENGUARD.
 * - TB 117-2013 → TB_117_2013; CAL 117 (sin 2013) → CAL_117.
 * - BAA / Buy American Act → BAA; TAA / Trade Agreements Act → TAA.
 */

export type CertContext = 'field' | 'free_text';

const SEATING = new Set(['task_seating', 'executive_seating', 'guest_seating']);
const DESKS = new Set(['private_office_desk', 'meeting_table', 'benching', 'workstation']);
const STORAGE = new Set(['storage']);

const BIFMA_NUMBERED = /\bBIFMA\s*X\s*(\d+(?:\.\d+)?)/g;
const BIFMA_CODES: Record<string, CertificationCode> = {
  '5.1': 'ANSI_BIFMA_X5_1',
  '5.5': 'ANSI_BIFMA_X5_5',
  '5.9': 'ANSI_BIFMA_X5_9',
  '7.1': 'ANSI_BIFMA_X7_1',
};
const LEVEL_NUMBER: Record<string, CertificationCode> = {
  '1': 'LEVEL_1',
  ONE: 'LEVEL_1',
  I: 'LEVEL_1',
  '2': 'LEVEL_2',
  TWO: 'LEVEL_2',
  II: 'LEVEL_2',
  '3': 'LEVEL_3',
  THREE: 'LEVEL_3',
  III: 'LEVEL_3',
};
const LEVEL_RE =
  /\bLEVEL\s*(?:®|\(R\))?\s*(?:CERTIFIED\s*)?[-:]?\s*(1|2|3|ONE|TWO|THREE|III|II|I)\b/g;

export interface CertificationResult {
  detected: DetectedCertification[];
  warnings: ImportWarning[];
}

function detectOne(
  original: string,
  context: CertContext,
  category: string | null,
): { found: DetectedCertification[]; ambiguous: boolean; unmapped: boolean } {
  const text = unifyDashes(original).trim();
  const upper = text.toUpperCase();
  const found: DetectedCertification[] = [];
  const add = (code: CertificationCode | null, via: DetectedCertification['via'] = 'explicit') =>
    found.push({ text: text.slice(0, 160), code, via });
  let ambiguous = false;
  let unmapped = false;

  // BIFMA con número.
  let numbered = false;
  for (const m of upper.matchAll(BIFMA_NUMBERED)) {
    numbered = true;
    const code = BIFMA_CODES[m[1] ?? ''];
    if (code) add(code);
    else unmapped = true;
  }
  // BIFMA sin número (no cuenta "BIFMA LEVEL", que es la certificación LEVEL).
  if (!numbered && /\bBIFMA\b/.test(upper) && !/\bBIFMA\s*(?:®\s*)?LEVEL\b/.test(upper)) {
    const inferred =
      category && SEATING.has(category)
        ? 'ANSI_BIFMA_X5_1'
        : category && DESKS.has(category)
          ? 'ANSI_BIFMA_X5_5'
          : category && STORAGE.has(category)
            ? 'ANSI_BIFMA_X5_9'
            : null;
    if (inferred) add(inferred, 'inferred_from_category');
    else {
      add(null);
      ambiguous = true;
    }
  }

  // LEVEL n.
  const levelSource =
    context === 'field' || /BIFMA|CERTIFIED|CERTIFICAD|CERTIFI[ÉE]/.test(upper) ? upper : text;
  for (const m of levelSource.matchAll(LEVEL_RE)) {
    const code = LEVEL_NUMBER[(m[1] ?? '').toUpperCase()];
    if (code) add(code);
  }

  // GREENGUARD.
  if (/GREENGUARD\s*GOLD|GREENGUARD\s*CHILDREN\s*(?:&|AND|Y|ET)\s*SCHOOLS/.test(upper)) {
    add('GREENGUARD_GOLD');
  } else if (/\bGREENGUARD\b/.test(upper)) add('GREENGUARD');

  // California TB 117.
  if (/(?:\bTB|TECHNICAL\s+BULLETIN|\bCAL(?:IFORNIA)?)\s*(?:TB\s*)?117\s*-?\s*2013/.test(upper)) {
    add('TB_117_2013');
  } else if (/\b(?:CAL(?:IFORNIA)?\s*(?:TB\s*)?|TB\s*)117\b/.test(upper)) add('CAL_117');

  // Compras del gobierno de EE. UU.
  if (/\bBAA\b|BUY\s+AMERICAN\s+ACT/.test(upper)) add('BAA');
  if (/\bTAA\b|TRADE\s+AGREEMENTS?\s+ACT/.test(upper)) add('TAA');

  if (found.length === 0 && context === 'field' && text) {
    add(null);
    unmapped = true;
  }
  return { found, ambiguous, unmapped };
}

/** Detecta en cada texto; un código aparece una sola vez (gana la mención explícita). */
export function detectCertifications(
  texts: readonly string[],
  options: { context: CertContext; category: string | null },
): CertificationResult {
  const byCode = new Map<string, DetectedCertification>();
  const nulls: DetectedCertification[] = [];
  const warnings = new Set<ImportWarning>();
  for (const t of texts) {
    if (!t.trim()) continue;
    const r = detectOne(t, options.context, options.category);
    if (r.ambiguous) warnings.add('certification_ambiguous');
    if (r.unmapped) warnings.add('certification_unmapped');
    for (const d of r.found) {
      if (d.code === null) {
        if (!nulls.some((n) => n.text === d.text)) nulls.push(d);
        continue;
      }
      const prev = byCode.get(d.code);
      if (!prev || (prev.via !== 'explicit' && d.via === 'explicit')) byCode.set(d.code, d);
    }
  }
  return { detected: [...byCode.values(), ...nulls], warnings: [...warnings] };
}
