import type { Executor } from '../migrate/executor';

/**
 * Foto del catálogo de Postgres (esquema public + extensiones + triggers + migraciones
 * registradas). Dos fotos iguales = mismo esquema. Se usa para probar que cada DOWN deja
 * la base EXACTAMENTE como estaba antes del UP correspondiente.
 */
const SNAPSHOT_SQL = `
SELECT line FROM (
  SELECT 'rel:' || c.relname || ':' || c.relkind::text || ':rls=' || c.relrowsecurity::text AS line
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
  UNION ALL
  SELECT 'col:' || table_name || '.' || column_name || ':' || udt_name || ':' || is_nullable
         || ':' || coalesce(column_default, '')
    FROM information_schema.columns WHERE table_schema = 'public'
  UNION ALL
  SELECT 'con:' || conrelid::regclass::text || ':' || conname || ':' || pg_get_constraintdef(oid)
    FROM pg_constraint WHERE connamespace = 'public'::regnamespace
  UNION ALL
  SELECT 'idx:' || indexname || ':' || indexdef FROM pg_indexes WHERE schemaname = 'public'
  UNION ALL
  SELECT 'type:' || t.typname || ':' || t.typtype::text
    FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
   WHERE n.nspname = 'public' AND t.typtype IN ('e', 'd')
  UNION ALL
  SELECT 'enum:' || t.typname || ':' || e.enumlabel
    FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
  UNION ALL
  SELECT 'fn:' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')'
    FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
  UNION ALL
  SELECT 'trg:' || tgrelid::regclass::text || ':' || tgname FROM pg_trigger WHERE NOT tgisinternal
  UNION ALL
  SELECT 'ext:' || extname FROM pg_extension
) s ORDER BY line`;

export async function schemaSnapshot(ex: Executor): Promise<string[]> {
  const rows = await ex.query<{ line: string }>(SNAPSHOT_SQL);
  const applied = await ex.query<{ line: string }>(
    `SELECT 'mig:' || version || ':' || tag AS line FROM public.schema_migrations ORDER BY version`,
  );
  return [...rows, ...applied].map((r) => r.line);
}
