-- DOWN de 0016_finder_chat. Pérdida de datos: el historial del Chat IA de los reemplazos y la
-- caja/tipo de cada render (los renders de chat quedan como renders comunes).
DROP TABLE IF EXISTS "finder_chat_messages";
--> statement-breakpoint
ALTER TABLE "finder_renders" DROP CONSTRAINT IF EXISTS "finder_renders_kind_ck";
--> statement-breakpoint
ALTER TABLE "finder_renders" DROP COLUMN IF EXISTS "box";
--> statement-breakpoint
ALTER TABLE "finder_renders" DROP COLUMN IF EXISTS "kind";
