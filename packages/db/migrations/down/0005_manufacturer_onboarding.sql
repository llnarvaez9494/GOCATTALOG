-- DOWN 0005_manufacturer_onboarding — quita el estado de onboarding y los datos comerciales
-- del fabricante. Se pierden: categorías elegidas, nombre legal, correo de cotizaciones,
-- teléfono, sitio web, moneda/umbral por defecto y el paso del wizard.
DROP TABLE IF EXISTS "public"."tenant_categories";--> statement-breakpoint
ALTER TABLE "public"."tenants" DROP CONSTRAINT IF EXISTS "tenants_onboarding_step_ck";--> statement-breakpoint
ALTER TABLE "public"."tenants" DROP CONSTRAINT IF EXISTS "tenants_enterprise_threshold_ck";--> statement-breakpoint
ALTER TABLE "public"."tenants" DROP CONSTRAINT IF EXISTS "tenants_currency_ck";--> statement-breakpoint
ALTER TABLE "public"."tenants" DROP COLUMN IF EXISTS "onboarding_completed_at";--> statement-breakpoint
ALTER TABLE "public"."tenants" DROP COLUMN IF EXISTS "onboarding_step";--> statement-breakpoint
ALTER TABLE "public"."tenants" DROP COLUMN IF EXISTS "enterprise_threshold";--> statement-breakpoint
ALTER TABLE "public"."tenants" DROP COLUMN IF EXISTS "currency";--> statement-breakpoint
ALTER TABLE "public"."tenants" DROP COLUMN IF EXISTS "website";--> statement-breakpoint
ALTER TABLE "public"."tenants" DROP COLUMN IF EXISTS "phone";--> statement-breakpoint
ALTER TABLE "public"."tenants" DROP COLUMN IF EXISTS "quote_email";--> statement-breakpoint
ALTER TABLE "public"."tenants" DROP COLUMN IF EXISTS "legal_name";
