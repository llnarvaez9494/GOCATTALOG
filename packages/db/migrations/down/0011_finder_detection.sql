-- DOWN de 0011_finder_detection.
-- PÉRDIDA DE DATOS: borra los resultados de detección del Finder (puntos de IA y manuales) y
-- los registros de costo de IA sin tenant (detecciones del Finder), porque tenant_id vuelve a
-- ser NOT NULL en image_generations.
ALTER TABLE "space_photos" DROP CONSTRAINT IF EXISTS "space_photos_detections_array_ck";
--> statement-breakpoint
ALTER TABLE "space_photos" DROP CONSTRAINT IF EXISTS "space_photos_detection_error_ck";
--> statement-breakpoint
ALTER TABLE "space_photos" DROP CONSTRAINT IF EXISTS "space_photos_detection_vocabulary_ck";
--> statement-breakpoint
ALTER TABLE "space_photos" DROP CONSTRAINT IF EXISTS "space_photos_detection_status_ck";
--> statement-breakpoint
ALTER TABLE "image_generations" DROP CONSTRAINT IF EXISTS "image_generations_tenant_product_ck";
--> statement-breakpoint
ALTER TABLE "space_photos" DROP COLUMN IF EXISTS "detection_finished_at";
--> statement-breakpoint
ALTER TABLE "space_photos" DROP COLUMN IF EXISTS "detection_started_at";
--> statement-breakpoint
ALTER TABLE "space_photos" DROP COLUMN IF EXISTS "detections";
--> statement-breakpoint
ALTER TABLE "space_photos" DROP COLUMN IF EXISTS "detection_provider";
--> statement-breakpoint
ALTER TABLE "space_photos" DROP COLUMN IF EXISTS "detection_error";
--> statement-breakpoint
ALTER TABLE "space_photos" DROP COLUMN IF EXISTS "detection_vocabulary";
--> statement-breakpoint
ALTER TABLE "space_photos" DROP COLUMN IF EXISTS "detection_status";
--> statement-breakpoint
DELETE FROM "image_generations" WHERE "tenant_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "image_generations" ALTER COLUMN "tenant_id" SET NOT NULL;
