-- DOWN 0004_ai_generation_log — vuelve image_generations a "solo renders de variante".
-- Las filas sin producto (detectar / segmentar / chat sin producto) no caben en el esquema
-- anterior (product_id y variant_hash NOT NULL): se borran antes de restaurar las restricciones.
ALTER TABLE "public"."image_generations" DROP CONSTRAINT IF EXISTS "image_generations_cached_cost_ck";--> statement-breakpoint
ALTER TABLE "public"."image_generations" DROP CONSTRAINT IF EXISTS "image_generations_variant_ck";--> statement-breakpoint
ALTER TABLE "public"."image_generations" DROP CONSTRAINT IF EXISTS "image_generations_status_ck";--> statement-breakpoint
ALTER TABLE "public"."image_generations" DROP CONSTRAINT IF EXISTS "image_generations_operation_ck";--> statement-breakpoint
DELETE FROM "public"."image_generations" WHERE "product_id" IS NULL OR "variant_hash" IS NULL;--> statement-breakpoint
ALTER TABLE "public"."image_generations" DROP COLUMN IF EXISTS "error";--> statement-breakpoint
ALTER TABLE "public"."image_generations" DROP COLUMN IF EXISTS "job_id";--> statement-breakpoint
ALTER TABLE "public"."image_generations" DROP COLUMN IF EXISTS "status";--> statement-breakpoint
ALTER TABLE "public"."image_generations" DROP COLUMN IF EXISTS "operation";--> statement-breakpoint
ALTER TABLE "public"."image_generations" ALTER COLUMN "variant_hash" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "public"."image_generations" ALTER COLUMN "product_id" SET NOT NULL;
