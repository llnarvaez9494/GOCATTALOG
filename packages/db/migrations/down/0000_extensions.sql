-- DOWN 0000_extensions — quita pgvector (falla si algo aún depende de él: es intencional).
DROP EXTENSION IF EXISTS vector;
