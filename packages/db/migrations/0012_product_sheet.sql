ALTER TABLE "products" ADD COLUMN "lead_time_max_weeks" integer;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "designer_name" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "key_features" jsonb;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "price_valid_until" date;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_lead_time_max_ck" CHECK ("products"."lead_time_max_weeks" is null or ("products"."lead_time_weeks" is not null and "products"."lead_time_max_weeks" >= "products"."lead_time_weeks"));--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_key_features_ck" CHECK ("products"."key_features" is null or jsonb_typeof("products"."key_features") = 'array');