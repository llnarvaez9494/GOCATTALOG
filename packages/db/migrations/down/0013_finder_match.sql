-- DOWN de 0013_finder_match. Pérdida de datos: vectores temporales de búsqueda del Finder y el
-- registro de costo de los embeddings (image_generations con operation = embed_image).
DROP TABLE IF EXISTS "finder_match_queries";
--> statement-breakpoint
DELETE FROM "image_generations" WHERE "operation" = 'embed_image';
--> statement-breakpoint
ALTER TABLE "image_generations" DROP CONSTRAINT IF EXISTS "image_generations_operation_ck";
--> statement-breakpoint
ALTER TABLE "image_generations" ADD CONSTRAINT "image_generations_operation_ck" CHECK ("image_generations"."operation" IN ('detect_objects', 'segment_object', 'replace_object', 'chat_edit'));
