export type { InferInsertModel, InferSelectModel } from 'drizzle-orm';

export { parseDatabaseUrl } from './env';
export { createDb, type Database } from './client';
export * as schema from './schema';
export {
  TENANT_TABLES,
  NULLABLE_TENANT_TABLES,
  GLOBAL_TABLES,
  OFFICE_CATEGORY_CODES,
  CERTIFICATION_STANDARD_CODES,
  EMBEDDING_DIMENSIONS,
} from './schema';
