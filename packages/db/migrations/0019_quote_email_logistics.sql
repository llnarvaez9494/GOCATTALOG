-- Prompt 22: servicio logístico en 3 tiers por tenant (tenant_service_pricing), quotes.service_tier
-- (reemplaza a requires_installation) y consultas "Hablar con un especialista".
CREATE TYPE "public"."service_tier" AS ENUM('dropoff', 'full_service', 'white_glove');--> statement-breakpoint
CREATE TYPE "public"."specialist_inquiry_status" AS ENUM('open', 'answered', 'closed');--> statement-breakpoint
CREATE TABLE "specialist_inquiries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"designer_id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"dealer_id" uuid,
	"product_id" uuid,
	"quote_id" uuid,
	"message" text NOT NULL,
	"status" "specialist_inquiry_status" DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"answered_at" timestamp with time zone,
	"answered_by" uuid,
	CONSTRAINT "specialist_inquiries_message_ck" CHECK (char_length("specialist_inquiries"."message") between 10 and 1000),
	CONSTRAINT "specialist_inquiries_context_ck" CHECK ("specialist_inquiries"."product_id" is not null or "specialist_inquiries"."quote_id" is not null),
	CONSTRAINT "specialist_inquiries_answered_ck" CHECK ("specialist_inquiries"."status" = 'open' or "specialist_inquiries"."answered_at" is not null)
);
--> statement-breakpoint
ALTER TABLE "specialist_inquiries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tenant_service_pricing" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"tier" "service_tier" NOT NULL,
	"base_fee_cents" integer DEFAULT 0 NOT NULL,
	"per_item_fee_cents" integer DEFAULT 0 NOT NULL,
	"lead_time_extra_days" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenant_service_pricing_fees_ck" CHECK ("tenant_service_pricing"."base_fee_cents" between 0 and 10000000 and "tenant_service_pricing"."per_item_fee_cents" between 0 and 1000000),
	CONSTRAINT "tenant_service_pricing_lead_ck" CHECK ("tenant_service_pricing"."lead_time_extra_days" between 0 and 365),
	CONSTRAINT "tenant_service_pricing_dropoff_ck" CHECK ("tenant_service_pricing"."tier" <> 'dropoff' or ("tenant_service_pricing"."base_fee_cents" = 0 and "tenant_service_pricing"."per_item_fee_cents" = 0))
);
--> statement-breakpoint
ALTER TABLE "tenant_service_pricing" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "service_tier" "service_tier" DEFAULT 'dropoff' NOT NULL;--> statement-breakpoint
ALTER TABLE "specialist_inquiries" ADD CONSTRAINT "specialist_inquiries_designer_fk" FOREIGN KEY ("designer_id") REFERENCES "public"."designers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "specialist_inquiries" ADD CONSTRAINT "specialist_inquiries_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "specialist_inquiries" ADD CONSTRAINT "specialist_inquiries_dealer_fk" FOREIGN KEY ("dealer_id") REFERENCES "public"."tenants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "specialist_inquiries" ADD CONSTRAINT "specialist_inquiries_product_fk" FOREIGN KEY ("tenant_id","product_id") REFERENCES "public"."products"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "specialist_inquiries" ADD CONSTRAINT "specialist_inquiries_quote_fk" FOREIGN KEY ("tenant_id","quote_id") REFERENCES "public"."quotes"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "specialist_inquiries" ADD CONSTRAINT "specialist_inquiries_answered_by_fk" FOREIGN KEY ("answered_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_service_pricing" ADD CONSTRAINT "tenant_service_pricing_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "specialist_inquiries_tenant_created_idx" ON "specialist_inquiries" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "specialist_inquiries_dealer_created_idx" ON "specialist_inquiries" USING btree ("dealer_id","created_at");--> statement-breakpoint
CREATE INDEX "specialist_inquiries_designer_created_idx" ON "specialist_inquiries" USING btree ("designer_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "tenant_service_pricing_tenant_tier_uq" ON "tenant_service_pricing" USING btree ("tenant_id","tier");--> statement-breakpoint
-- Datos: requires_installation = true → full_service; false → dropoff (la columna es NOT NULL desde
-- 0018, no hay NULL). installation_cost_cents no se toca: en cotizaciones enviadas es historial y en
-- borradores el servidor lo recalcula con el modelo nuevo (base + por artículo × unidades).
UPDATE "quotes" SET "service_tier" = CASE WHEN "requires_installation" THEN 'full_service'::"service_tier" ELSE 'dropoff'::"service_tier" END;--> statement-breakpoint
-- Ida y vuelta sin pérdida: si un DOWN anterior guardó el tier exacto (white_glove) en
-- payload_json._service_tier_0019, se restaura y se quita la marca.
UPDATE "quotes" SET "service_tier" = ("payload_json" ->> '_service_tier_0019')::"service_tier" WHERE "requires_installation" AND "payload_json" ->> '_service_tier_0019' IN ('full_service', 'white_glove');--> statement-breakpoint
UPDATE "quotes" SET "payload_json" = "payload_json" - '_service_tier_0019' WHERE "payload_json" ->> '_service_tier_0019' IS NOT NULL;--> statement-breakpoint
-- Un tenant con cotizaciones que ya pedían servicio sigue teniendo tarifa (la de referencia del
-- Prompt 22): sin esto, sus borradores quedarían en "Consultar con el dealer" y bloqueados.
INSERT INTO "tenant_service_pricing" ("tenant_id", "tier", "base_fee_cents", "per_item_fee_cents", "lead_time_extra_days") SELECT DISTINCT "tenant_id", "service_tier", CASE WHEN "service_tier" = 'white_glove' THEN 30000 ELSE 15000 END, CASE WHEN "service_tier" = 'white_glove' THEN 2500 ELSE 1500 END, CASE WHEN "service_tier" = 'white_glove' THEN 5 ELSE 2 END FROM "quotes" WHERE "service_tier" <> 'dropoff' ON CONFLICT ("tenant_id", "tier") DO NOTHING;--> statement-breakpoint
ALTER TABLE "quotes" DROP CONSTRAINT "quotes_installation_cost_ck";--> statement-breakpoint
ALTER TABLE "quotes" DROP COLUMN "requires_installation";--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_installation_cost_ck" CHECK ("quotes"."installation_cost_cents" >= 0 and ("quotes"."service_tier" <> 'dropoff' or "quotes"."installation_cost_cents" = 0));