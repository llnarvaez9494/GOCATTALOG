-- DOWN de 0019_quote_email_logistics. requires_installation vuelve DERIVADO del tier
-- (service_tier <> 'dropoff'): full_service y white_glove → true, dropoff → false; el costo
-- (installation_cost_cents) se conserva. white_glove no cabe en un booleano: se guarda en
-- payload_json._service_tier_0019 y el UP lo restaura (ida y vuelta sin pérdida). Las tablas
-- nuevas (tarifas por tenant, consultas de especialista) no existen en 0018 y se eliminan.
ALTER TABLE "quotes" ADD COLUMN "requires_installation" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "quotes" SET "requires_installation" = ("service_tier" <> 'dropoff');--> statement-breakpoint
UPDATE "quotes" SET "payload_json" = COALESCE("payload_json", '{}'::jsonb) || jsonb_build_object('_service_tier_0019', "service_tier"::text) WHERE "service_tier" = 'white_glove';--> statement-breakpoint
ALTER TABLE "quotes" DROP CONSTRAINT IF EXISTS "quotes_installation_cost_ck";--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_installation_cost_ck" CHECK ("quotes"."installation_cost_cents" >= 0 and ("quotes"."requires_installation" or "quotes"."installation_cost_cents" = 0));--> statement-breakpoint
ALTER TABLE "quotes" DROP COLUMN IF EXISTS "service_tier";--> statement-breakpoint
DROP TABLE IF EXISTS "specialist_inquiries", "tenant_service_pricing" CASCADE;--> statement-breakpoint
DROP TYPE IF EXISTS "public"."specialist_inquiry_status";--> statement-breakpoint
DROP TYPE IF EXISTS "public"."service_tier";
