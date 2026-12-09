-- DOWN 0001_init — elimina todas las tablas y tipos creados por 0001 (orden inverso de FKs).
DROP TABLE IF EXISTS "public"."audit_log";
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."session_purchases";
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."stripe_events";
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."addon_requests";
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."product_embeddings";
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."sessions_usage";
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."image_generations";
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."quote_items";
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."quotes";
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."catalog_changes";
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."catalog_versions";
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."product_com";
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."product_assets";
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."product_certifications";
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."product_specs";
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."product_variants";
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."products";
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."designer_links";
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."designers";
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."users";
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."tenants";
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."office_categories";
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."certification_standards";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."user_role";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."subscription_status";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."subscription_plan";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."quote_status";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."product_status";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."product_availability";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."premium_status";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."designer_status";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."designer_link_status";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."data_status";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."certification_status";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."catalog_change_status";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."asset_type";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."asset_status";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."approval_policy";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."addon_type";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."addon_status";
