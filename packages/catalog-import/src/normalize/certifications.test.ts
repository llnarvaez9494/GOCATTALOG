import { describe, expect, it } from 'vitest';

import { detectCertifications } from './certifications';

/**
 * Tabla del reporte: texto detectado → código de `certification_standards`.
 * [texto, categoría, códigos esperados, aviso esperado]
 */
const TABLE: [string, string | null, (string | null)[], string | null][] = [
  ['ANSI/BIFMA X5.1-2017', null, ['ANSI_BIFMA_X5_1'], null],
  ['BIFMA X5.1', null, ['ANSI_BIFMA_X5_1'], null],
  ['ANSI-BIFMA x5.1', null, ['ANSI_BIFMA_X5_1'], null],
  ['ANSI/BIFMA X5.5-2021', null, ['ANSI_BIFMA_X5_5'], null],
  ['ANSI/BIFMA X5.9-2019', null, ['ANSI_BIFMA_X5_9'], null],
  ['ANSI/BIFMA X7.1-2011 (R2016)', null, ['ANSI_BIFMA_X7_1'], null],
  ['Meets ANSI/BIFMA standards', 'task_seating', ['ANSI_BIFMA_X5_1'], null],
  ['ANSI/BIFMA compliant', 'private_office_desk', ['ANSI_BIFMA_X5_5'], null],
  ['BIFMA tested', 'storage', ['ANSI_BIFMA_X5_9'], null],
  ['BIFMA certified', 'lounge', [null], 'certification_ambiguous'],
  ['BIFMA X5.4', 'lounge', [null], 'certification_unmapped'],
  ['LEVEL 2', null, ['LEVEL_2'], null],
  ['LEVEL® 2 Certified', null, ['LEVEL_2'], null],
  ['BIFMA level 2', null, ['LEVEL_2'], null],
  ['Level 3', null, ['LEVEL_3'], null],
  ['LEVEL 1', null, ['LEVEL_1'], null],
  ['GREENGUARD Gold', null, ['GREENGUARD_GOLD'], null],
  ['UL GREENGUARD Gold Certified', null, ['GREENGUARD_GOLD'], null],
  ['GREENGUARD Children & Schools', null, ['GREENGUARD_GOLD'], null],
  ['GREENGUARD Certified', null, ['GREENGUARD'], null],
  ['CAL TB 117-2013', null, ['TB_117_2013'], null],
  ['TB117-2013', null, ['TB_117_2013'], null],
  ['California Technical Bulletin 117-2013', null, ['TB_117_2013'], null],
  ['CAL 117', null, ['CAL_117'], null],
  ['Cal TB 117', null, ['CAL_117'], null],
  ['BAA compliant', null, ['BAA'], null],
  ['Buy American Act', null, ['BAA'], null],
  ['TAA compliant', null, ['TAA'], null],
  ['Trade Agreements Act', null, ['TAA'], null],
  ['FSC certified wood', null, [null], 'certification_unmapped'],
  ['SCS Indoor Advantage Gold', null, [null], 'certification_unmapped'],
];

describe('certificaciones: texto → código', () => {
  it.each(TABLE)('%s (categoría %s) → %j', (text, category, codes, warning) => {
    const r = detectCertifications([text], { context: 'field', category });
    expect(r.detected.map((d) => d.code)).toEqual(codes);
    if (warning) expect(r.warnings).toContain(warning);
    else expect(r.warnings).toEqual([]);
  });

  it('marca las inferidas por categoría', () => {
    const r = detectCertifications(['Meets ANSI/BIFMA standards'], {
      context: 'field',
      category: 'benching',
    });
    expect(r.detected).toEqual([
      {
        text: 'Meets ANSI/BIFMA standards',
        code: 'ANSI_BIFMA_X5_5',
        via: 'inferred_from_category',
      },
    ]);
  });

  it('varias en un texto y sin duplicados (gana la explícita)', () => {
    const r = detectCertifications(['ANSI/BIFMA X5.1, LEVEL 2', 'BIFMA compliant', 'Level 2'], {
      context: 'field',
      category: 'task_seating',
    });
    expect(r.detected.map((d) => [d.code, d.via])).toEqual([
      ['ANSI_BIFMA_X5_1', 'explicit'],
      ['LEVEL_2', 'explicit'],
    ]);
  });

  it('en texto libre "Level 2 adjustable arms" no es una certificación', () => {
    const r = detectCertifications(['Level 2 adjustable arms'], {
      context: 'free_text',
      category: null,
    });
    expect(r.detected).toEqual([]);
    const upper = detectCertifications(['Certified LEVEL 2'], {
      context: 'free_text',
      category: null,
    });
    expect(upper.detected.map((d) => d.code)).toEqual(['LEVEL_2']);
  });
});
