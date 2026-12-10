ALTER TABLE "image_generations" ALTER COLUMN "tenant_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "space_photos" ADD COLUMN "detection_status" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "space_photos" ADD COLUMN "detection_vocabulary" text;--> statement-breakpoint
ALTER TABLE "space_photos" ADD COLUMN "detection_error" text;--> statement-breakpoint
ALTER TABLE "space_photos" ADD COLUMN "detection_provider" text;--> statement-breakpoint
ALTER TABLE "space_photos" ADD COLUMN "detections" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "space_photos" ADD COLUMN "detection_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "space_photos" ADD COLUMN "detection_finished_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "image_generations" ADD CONSTRAINT "image_generations_tenant_product_ck" CHECK ("image_generations"."tenant_id" IS NOT NULL OR "image_generations"."product_id" IS NULL);--> statement-breakpoint
ALTER TABLE "space_photos" ADD CONSTRAINT "space_photos_detection_status_ck" CHECK ("space_photos"."detection_status" IN ('none', 'running', 'succeeded', 'failed'));--> statement-breakpoint
ALTER TABLE "space_photos" ADD CONSTRAINT "space_photos_detection_vocabulary_ck" CHECK ("space_photos"."detection_vocabulary" IS NULL OR "space_photos"."detection_vocabulary" IN ('office', 'generic'));--> statement-breakpoint
ALTER TABLE "space_photos" ADD CONSTRAINT "space_photos_detection_error_ck" CHECK ("space_photos"."detection_error" IS NULL OR "space_photos"."detection_error" IN ('timeout', 'unavailable', 'provider'));--> statement-breakpoint
ALTER TABLE "space_photos" ADD CONSTRAINT "space_photos_detections_array_ck" CHECK (jsonb_typeof("space_photos"."detections") = 'array');