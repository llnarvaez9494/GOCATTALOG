-- 0000_extensions — habilita pgvector (búsqueda vectorial, Prompt 14).
-- En Supabase las extensiones viven en el esquema `extensions`; en otros Postgres
-- (pgvector/pgvector en CI, PGlite en tests) se instala en el esquema por defecto.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'extensions') THEN
    CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;
  ELSE
    CREATE EXTENSION IF NOT EXISTS vector;
  END IF;
END
$$;
