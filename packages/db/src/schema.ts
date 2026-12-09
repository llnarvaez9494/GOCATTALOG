/**
 * Esquema Drizzle. Vacío a propósito: las tablas (tenants, catálogos, productos…)
 * y el driver de base de datos se definen en un prompt posterior.
 */
export const schema = {} as const;

export type Schema = typeof schema;
