ALTER TABLE "product_com" ADD COLUMN "upcharge" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "product_variants" ADD COLUMN "quickship" boolean;--> statement-breakpoint
ALTER TABLE "quote_items" ADD COLUMN "configuration_json" jsonb;--> statement-breakpoint
ALTER TABLE "product_com" ADD CONSTRAINT "product_com_upcharge_ck" CHECK ("product_com"."upcharge" is null or "product_com"."upcharge" >= 0);--> statement-breakpoint
ALTER TABLE "quote_items" ADD CONSTRAINT "quote_items_configuration_ck" CHECK ("quote_items"."configuration_json" is null or jsonb_typeof("quote_items"."configuration_json") = 'object');