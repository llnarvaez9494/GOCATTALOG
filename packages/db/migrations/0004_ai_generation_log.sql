ALTER TABLE "image_generations" ALTER COLUMN "product_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "image_generations" ALTER COLUMN "variant_hash" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "image_generations" ADD COLUMN "operation" text DEFAULT 'replace_object' NOT NULL;--> statement-breakpoint
ALTER TABLE "image_generations" ADD COLUMN "status" text DEFAULT 'succeeded' NOT NULL;--> statement-breakpoint
ALTER TABLE "image_generations" ADD COLUMN "job_id" text;--> statement-breakpoint
ALTER TABLE "image_generations" ADD COLUMN "error" text;--> statement-breakpoint
ALTER TABLE "image_generations" ADD CONSTRAINT "image_generations_operation_ck" CHECK ("image_generations"."operation" IN ('detect_objects', 'segment_object', 'replace_object', 'chat_edit'));--> statement-breakpoint
ALTER TABLE "image_generations" ADD CONSTRAINT "image_generations_status_ck" CHECK ("image_generations"."status" IN ('succeeded', 'failed'));--> statement-breakpoint
ALTER TABLE "image_generations" ADD CONSTRAINT "image_generations_variant_ck" CHECK ("image_generations"."operation" <> 'replace_object' OR ("image_generations"."product_id" IS NOT NULL AND "image_generations"."variant_hash" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "image_generations" ADD CONSTRAINT "image_generations_cached_cost_ck" CHECK (NOT "image_generations"."cached" OR "image_generations"."cost_usd" = 0);