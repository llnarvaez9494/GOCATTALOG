-- DOWN de 0015_product_configurator. Pérdida de datos: la configuración exacta guardada en
-- quote_items (atributos, COM, desglose), el quick-ship por variante y el cargo COM.
ALTER TABLE "quote_items" DROP CONSTRAINT IF EXISTS "quote_items_configuration_ck";
--> statement-breakpoint
ALTER TABLE "product_com" DROP CONSTRAINT IF EXISTS "product_com_upcharge_ck";
--> statement-breakpoint
ALTER TABLE "quote_items" DROP COLUMN IF EXISTS "configuration_json";
--> statement-breakpoint
ALTER TABLE "product_variants" DROP COLUMN IF EXISTS "quickship";
--> statement-breakpoint
ALTER TABLE "product_com" DROP COLUMN IF EXISTS "upcharge";
