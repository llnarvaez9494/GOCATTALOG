/**
 * Utilidades SOLO para tests (dependen de PGlite, que es devDependency de este paquete).
 * Nunca importar desde código de producción.
 */
export { createTestDb, pgErrorCode, pgliteExecutor, type TestDb } from './test-db';
export { schemaSnapshot } from './snapshot';
export { migrateUp, migrateDown, loadMigrations } from '../migrate/runner';
export { seed } from '../seed/seed';
export { SEED_IDS } from '../seed/data';
