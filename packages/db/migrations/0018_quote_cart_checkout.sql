CREATE TYPE "public"."quote_order_type" AS ENUM('quote', 'direct_purchase');--> statement-breakpoint
ALTER TYPE "public"."quote_status" ADD VALUE 'approved' BEFORE 'sent';--> statement-breakpoint
ALTER TYPE "public"."quote_status" ADD VALUE 'ordered' BEFORE 'sent';--> statement-breakpoint
ALTER TABLE "quote_items" ADD COLUMN "product_name" text;--> statement-breakpoint
-- Snapshots: los ítems sobreviven a que el producto cambie o se borre (soft delete).
UPDATE "quote_items" qi SET "product_name" = p."name" FROM "products" p WHERE p."id" = qi."product_id";--> statement-breakpoint
ALTER TABLE "quote_items" ALTER COLUMN "product_name" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "quote_items" ADD COLUMN "variant_name" text;--> statement-breakpoint
-- Misma regla que variantLabel() de @gocattalog/domain: valores simples, claves en orden "C".
UPDATE "quote_items" qi SET "variant_name" = (
  SELECT string_agg(e.key || ': ' || (e.value #>> '{}'), ' · ' ORDER BY e.key COLLATE "C")
    FROM "product_variants" v, jsonb_each(v."options_json") e
   WHERE v."id" = qi."variant_id" AND jsonb_typeof(e.value) IN ('string', 'number', 'boolean'))
 WHERE qi."variant_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "requires_installation" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "installation_cost_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "order_type" "quote_order_type" DEFAULT 'quote' NOT NULL;--> statement-breakpoint
-- Antes del índice único: dos addToQuote simultáneos (antes de 0018) podían dejar DOS borradores
-- del mismo diseñador y fabricante. Se consolidan en el más antiguo: sus ítems pasan a él, el
-- resto queda 'cancelled' (las cotizaciones nunca se borran) y el total del borrador se recalcula.
WITH ranked AS (
  SELECT "id", first_value("id") OVER (PARTITION BY "designer_id", "tenant_id" ORDER BY "created_at", "id") AS keep_id
    FROM "quotes" WHERE "status" = 'draft')
UPDATE "quote_items" qi SET "quote_id" = r.keep_id
  FROM ranked r WHERE qi."quote_id" = r."id" AND r."id" <> r.keep_id;--> statement-breakpoint
WITH ranked AS (
  SELECT "id", first_value("id") OVER (PARTITION BY "designer_id", "tenant_id" ORDER BY "created_at", "id") AS keep_id
    FROM "quotes" WHERE "status" = 'draft')
UPDATE "quotes" q SET "status" = 'cancelled', "total" = 0, "updated_at" = now()
  FROM ranked r WHERE q."id" = r."id" AND r."id" <> r.keep_id;--> statement-breakpoint
UPDATE "quotes" q SET "total" = coalesce((
  SELECT round(sum(qi."quantity" * qi."unit_price"), 2) FROM "quote_items" qi WHERE qi."quote_id" = q."id"), 0)
 WHERE q."status" = 'draft';--> statement-breakpoint
CREATE UNIQUE INDEX "quotes_designer_tenant_draft_uq" ON "quotes" USING btree ("designer_id","tenant_id") WHERE "quotes"."status" = 'draft';--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_installation_cost_ck" CHECK ("quotes"."installation_cost_cents" >= 0 and ("quotes"."requires_installation" or "quotes"."installation_cost_cents" = 0));--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_ordered_ck" CHECK (("quotes"."status"::text = 'ordered') = ("quotes"."order_type" = 'direct_purchase'));;--> statement-breakpoint
-- Carrito (Prompt 21): un ítem se puede quitar SOLO mientras su cotización es borrador.
-- quotes sigue sin DELETE/TRUNCATE; quote_items sigue sin TRUNCATE.
CREATE FUNCTION "public"."gc_guard_quote_item_delete"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "public"."quotes" q
              WHERE q."id" = OLD."quote_id" AND q."tenant_id" = OLD."tenant_id" AND q."status" = 'draft') THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Borrado físico no permitido en %: solo se quitan ítems de una cotización en borrador', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END
$$;
--> statement-breakpoint
DROP TRIGGER "quote_items_no_delete" ON "public"."quote_items";--> statement-breakpoint
CREATE TRIGGER "quote_items_delete_draft_only" BEFORE DELETE ON "public"."quote_items"
  FOR EACH ROW EXECUTE FUNCTION "public"."gc_guard_quote_item_delete"();
