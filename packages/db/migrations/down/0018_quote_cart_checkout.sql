-- DOWN de 0018_quote_cart_checkout. Pérdida de datos documentada: instalación (marca y costo),
-- tipo de pedido y snapshots de nombre/variante de los ítems. Los estados approved/ordered pasan
-- a 'accepted'. Vuelve el bloqueo total de DELETE en quote_items.
DROP TRIGGER IF EXISTS "quote_items_delete_draft_only" ON "public"."quote_items";--> statement-breakpoint
DROP FUNCTION IF EXISTS "public"."gc_guard_quote_item_delete"();--> statement-breakpoint
CREATE TRIGGER "quote_items_no_delete" BEFORE DELETE ON "public"."quote_items"
  FOR EACH ROW EXECUTE FUNCTION "public"."gc_prevent_quote_history_delete"();--> statement-breakpoint
DROP INDEX IF EXISTS "quotes_designer_tenant_draft_uq";--> statement-breakpoint
ALTER TABLE "quotes" DROP CONSTRAINT IF EXISTS "quotes_ordered_ck";--> statement-breakpoint
ALTER TABLE "quotes" DROP CONSTRAINT IF EXISTS "quotes_installation_cost_ck";--> statement-breakpoint
ALTER TABLE "quote_items" DROP COLUMN IF EXISTS "variant_name";--> statement-breakpoint
ALTER TABLE "quote_items" DROP COLUMN IF EXISTS "product_name";--> statement-breakpoint
ALTER TABLE "quotes" DROP COLUMN IF EXISTS "order_type";--> statement-breakpoint
ALTER TABLE "quotes" DROP COLUMN IF EXISTS "installation_cost_cents";--> statement-breakpoint
ALTER TABLE "quotes" DROP COLUMN IF EXISTS "requires_installation";--> statement-breakpoint
DROP TYPE IF EXISTS "public"."quote_order_type";--> statement-breakpoint
-- Postgres no permite quitar valores de un enum: se recrea el tipo.
ALTER TABLE "quotes" ALTER COLUMN "status" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "quotes" ALTER COLUMN "status" TYPE text;--> statement-breakpoint
UPDATE "quotes" SET "status" = 'accepted' WHERE "status" IN ('approved', 'ordered');--> statement-breakpoint
DROP TYPE "public"."quote_status";--> statement-breakpoint
CREATE TYPE "public"."quote_status" AS ENUM('draft', 'submitted', 'sent', 'accepted', 'rejected', 'expired', 'cancelled');--> statement-breakpoint
ALTER TABLE "quotes" ALTER COLUMN "status" TYPE "public"."quote_status" USING "status"::"public"."quote_status";--> statement-breakpoint
ALTER TABLE "quotes" ALTER COLUMN "status" SET DEFAULT 'draft';
