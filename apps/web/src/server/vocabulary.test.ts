import { schema } from '@gocattalog/db';
import {
  ADDON_TYPE_CODES,
  AVAILABILITY_CODES,
  CERTIFICATION_CODES,
  CERTIFICATION_STATUS_CODES,
  OFFICE_CATEGORY_CODES,
} from '@gocattalog/domain';
import { MESSAGES } from '@gocattalog/ui';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createHarness, type Harness } from './testing/harness';

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h.close();
});

const sorted = (values: readonly string[]) => [...values].sort();

/** Las traducciones de la interfaz cubren exactamente los códigos de la base. */
describe('vocabulario traducido = códigos de la base', () => {
  it('enums de Drizzle', () => {
    expect(sorted(schema.productAvailability.enumValues)).toEqual(sorted(AVAILABILITY_CODES));
    expect(sorted(schema.addonType.enumValues)).toEqual(sorted(ADDON_TYPE_CODES));
    expect(sorted(schema.certificationStatus.enumValues)).toEqual(
      sorted(CERTIFICATION_STATUS_CODES),
    );
  });

  it('filas de referencia sembradas por la migración 0002', async () => {
    const categories = await h.t.db
      .select({ code: schema.officeCategories.code })
      .from(schema.officeCategories);
    const standards = await h.t.db
      .select({ code: schema.certificationStandards.code })
      .from(schema.certificationStandards);
    expect(sorted(categories.map((r) => r.code))).toEqual(sorted(OFFICE_CATEGORY_CODES));
    expect(sorted(standards.map((r) => r.code))).toEqual(sorted(CERTIFICATION_CODES));
  });

  it('cada código de la base tiene traducción en en, fr y es', async () => {
    const categories = await h.t.db
      .select({ code: schema.officeCategories.code })
      .from(schema.officeCategories);
    for (const messages of Object.values(MESSAGES)) {
      for (const { code } of categories) {
        expect(messages.officeCategory[code as keyof typeof messages.officeCategory]).toBeTruthy();
      }
    }
  });
});
