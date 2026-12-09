import { asc, eq, inArray, schema, type AppDatabase } from '@gocattalog/db';

const { officeCategories, tenantCategories } = schema;

export interface CategoryOption {
  code: string;
  label: string;
}

/** Todas las categorías de la tabla de referencia, en su orden. */
export async function listOfficeCategories(db: AppDatabase): Promise<CategoryOption[]> {
  return db
    .select({ code: officeCategories.code, label: officeCategories.label })
    .from(officeCategories)
    .orderBy(asc(officeCategories.sortOrder), asc(officeCategories.code));
}

/** Códigos que el fabricante eligió en el onboarding (paso 4). */
export async function selectedCategoryCodes(db: AppDatabase, tenantId: string): Promise<string[]> {
  const rows = await db
    .select({ code: tenantCategories.categoryCode })
    .from(tenantCategories)
    .where(eq(tenantCategories.tenantId, tenantId));
  return rows.map((r) => r.code);
}

/**
 * Categorías que el Finder muestra como filtros para un tenant: las que el fabricante eligió.
 * Un tenant sin selección (anterior al onboarding) muestra todas: nunca un Finder vacío.
 */
export async function finderCategoriesFor(
  db: AppDatabase,
  tenantId: string,
): Promise<CategoryOption[]> {
  const selected = await selectedCategoryCodes(db, tenantId);
  if (selected.length === 0) return listOfficeCategories(db);
  return db
    .select({ code: officeCategories.code, label: officeCategories.label })
    .from(officeCategories)
    .where(inArray(officeCategories.code, selected))
    .orderBy(asc(officeCategories.sortOrder), asc(officeCategories.code));
}
