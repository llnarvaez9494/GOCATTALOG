import { schema } from '@gocattalog/db';
import {
  ADDON_TYPE_CODES,
  ASSET_STATUS_CODES,
  ASSET_TYPE_CODES,
  ASSET_TYPES,
  PENDABLE_FIELD_PATHS,
  PRODUCT_STATUS_CODES,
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

  it('catálogo (0006): tipos de asset, estados y campos "pendiente"', async () => {
    expect(sorted(schema.productStatus.enumValues)).toEqual(sorted(PRODUCT_STATUS_CODES));
    expect(sorted(schema.assetStatus.enumValues)).toEqual(sorted(ASSET_STATUS_CODES));
    const types = await h.t.db
      .select({ code: schema.assetTypes.code, group: schema.assetTypes.groupCode })
      .from(schema.assetTypes)
      .orderBy(schema.assetTypes.sortOrder);
    expect(types.map((t) => t.code)).toEqual([...ASSET_TYPE_CODES]);
    for (const t of types) {
      expect(ASSET_TYPES[t.code as keyof typeof ASSET_TYPES].group).toBe(t.group);
    }
    const pendable = Object.values(PENDABLE_FIELD_PATHS);
    const byTable = (table: string) =>
      sorted(pendable.filter((p) => p.table === table).map((p) => p.column));
    expect(byTable('products')).toEqual(sorted(schema.PENDABLE_PRODUCT_FIELDS));
    expect(byTable('product_specs')).toEqual(sorted(schema.PENDABLE_SPEC_FIELDS));
    expect(byTable('product_com')).toEqual(sorted(schema.PENDABLE_COM_FIELDS));
    for (const messages of Object.values(MESSAGES)) {
      for (const code of ASSET_TYPE_CODES) expect(messages.assetType[code]).toBeTruthy();
    }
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
