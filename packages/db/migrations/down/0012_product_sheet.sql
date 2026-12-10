-- DOWN de 0012_product_sheet. Pérdida de datos: diseñador, descripción, características,
-- vigencia del precio y extremo superior del plazo de entrega de cada producto.
ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "products_key_features_ck";
--> statement-breakpoint
ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "products_lead_time_max_ck";
--> statement-breakpoint
ALTER TABLE "products" DROP COLUMN IF EXISTS "price_valid_until";
--> statement-breakpoint
ALTER TABLE "products" DROP COLUMN IF EXISTS "key_features";
--> statement-breakpoint
ALTER TABLE "products" DROP COLUMN IF EXISTS "description";
--> statement-breakpoint
ALTER TABLE "products" DROP COLUMN IF EXISTS "designer_name";
--> statement-breakpoint
ALTER TABLE "products" DROP COLUMN IF EXISTS "lead_time_max_weeks";
