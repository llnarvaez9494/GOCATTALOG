-- DOWN de 0014_finder_replace. Pérdida de datos: sesiones de reemplazo del Finder y el
-- histórico de imágenes generadas (los archivos en el bucket space-photos quedan huérfanos).
DROP TABLE IF EXISTS "finder_renders";
--> statement-breakpoint
DROP TABLE IF EXISTS "finder_replace_sessions";
