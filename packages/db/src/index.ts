export type { InferInsertModel, InferSelectModel } from 'drizzle-orm';

export { parseDatabaseUrl } from './env';
export { createDb, type AppDatabase } from './client';
export * as schema from './schema';
export {
  TENANT_TABLES,
  NULLABLE_TENANT_TABLES,
  GLOBAL_TABLES,
  OFFICE_CATEGORY_CODES,
  CERTIFICATION_STANDARD_CODES,
  EMBEDDING_DIMENSIONS,
} from './schema';

/**
 * Operadores SQL de Drizzle re-exportados: los consumidores (apps/web) los importan de aquí
 * para usar la MISMA copia de drizzle-orm que el esquema (pnpm puede instalar otra copia
 * con distintas peer deps y los tipos dejarían de coincidir).
 */
export {
  and,
  asc,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';
