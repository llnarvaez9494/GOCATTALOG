CREATE TYPE "public"."addon_status" AS ENUM('requested', 'paid', 'in_progress', 'completed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."addon_type" AS ENUM('seo', 'marketing', 'google_business', 'other');--> statement-breakpoint
CREATE TYPE "public"."approval_policy" AS ENUM('manual', 'auto_verified_domain', 'auto');--> statement-breakpoint
CREATE TYPE "public"."asset_status" AS ENUM('available', 'pending');--> statement-breakpoint
CREATE TYPE "public"."asset_type" AS ENUM('tear_sheet', 'cet', 'revit', 'sketchup', 'dwg', 'bim', 'white_bg_photo', '3d_model', 'video', 'manual', 'presentation');--> statement-breakpoint
CREATE TYPE "public"."catalog_change_status" AS ENUM('pending', 'approved', 'rejected', 'applied');--> statement-breakpoint
CREATE TYPE "public"."certification_status" AS ENUM('certified', 'pending', 'not_applicable');--> statement-breakpoint
CREATE TYPE "public"."data_status" AS ENUM('pending', 'complete');--> statement-breakpoint
CREATE TYPE "public"."designer_link_status" AS ENUM('pending', 'approved', 'rejected', 'revoked');--> statement-breakpoint
CREATE TYPE "public"."designer_status" AS ENUM('pending', 'verified', 'rejected', 'suspended');--> statement-breakpoint
CREATE TYPE "public"."premium_status" AS ENUM('free', 'premium');--> statement-breakpoint
CREATE TYPE "public"."product_availability" AS ENUM('in_stock', 'made_to_order', 'backorder', 'discontinued');--> statement-breakpoint
CREATE TYPE "public"."product_status" AS ENUM('draft', 'active', 'discontinued');--> statement-breakpoint
CREATE TYPE "public"."quote_status" AS ENUM('draft', 'submitted', 'sent', 'accepted', 'rejected', 'expired', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."subscription_plan" AS ENUM('manufacturer_monthly', 'manufacturer_annual', 'dealer_monthly', 'dealer_annual');--> statement-breakpoint
CREATE TYPE "public"."subscription_status" AS ENUM('active', 'past_due', 'canceled', 'none');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('admin', 'manufacturer', 'dealer', 'designer');--> statement-breakpoint
CREATE TABLE "certification_standards" (
	"code" text PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "certification_standards" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "office_categories" (
	"code" text PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "office_categories" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "designer_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"designer_id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"status" "designer_link_status" DEFAULT 'pending' NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"rejection_reason" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "designer_links_designer_tenant_uq" UNIQUE("designer_id","tenant_id"),
	CONSTRAINT "designer_links_attempts_ck" CHECK ("designer_links"."attempts" >= 0)
);
--> statement-breakpoint
ALTER TABLE "designer_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "designers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"company" text,
	"website" text,
	"credentials_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" "designer_status" DEFAULT 'pending' NOT NULL,
	"stripe_customer_id" text,
	"premium_status" "premium_status" DEFAULT 'free' NOT NULL,
	"premium_since" timestamp with time zone,
	"extra_sessions_balance" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "designers_stripe_customer_id_uq" UNIQUE("stripe_customer_id"),
	CONSTRAINT "designers_user_uq" UNIQUE("user_id"),
	CONSTRAINT "designers_extra_sessions_ck" CHECK ("designers"."extra_sessions_balance" >= 0)
);
--> statement-breakpoint
ALTER TABLE "designers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tenants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"branding_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"contact_email" text NOT NULL,
	"locale_default" text DEFAULT 'en-US' NOT NULL,
	"approval_policy" "approval_policy" DEFAULT 'manual' NOT NULL,
	"stripe_customer_id" text,
	"subscription_status" "subscription_status" DEFAULT 'none' NOT NULL,
	"subscription_plan" "subscription_plan",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenants_stripe_customer_id_uq" UNIQUE("stripe_customer_id")
);
--> statement-breakpoint
ALTER TABLE "tenants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"role" "user_role" NOT NULL,
	"email" text NOT NULL,
	"email_domain" text NOT NULL,
	"verified_at" timestamp with time zone,
	"auth_provider_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_auth_provider_id_uq" UNIQUE("auth_provider_id"),
	CONSTRAINT "users_tenant_by_role_ck" CHECK (("users"."role" in ('manufacturer', 'dealer')) = ("users"."tenant_id" is not null)),
	CONSTRAINT "users_email_domain_lower_ck" CHECK ("users"."email_domain" = lower("users"."email_domain"))
);
--> statement-breakpoint
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "catalog_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"product_id" uuid,
	"field" text NOT NULL,
	"old_value" jsonb,
	"new_value" jsonb,
	"status" "catalog_change_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "catalog_changes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "catalog_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"source_file_url" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "catalog_versions_tenant_id_uq" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "catalog_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "product_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"type" "asset_type" NOT NULL,
	"file_url" text,
	"status" "asset_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_assets_file_ck" CHECK ("product_assets"."status" <> 'available' or "product_assets"."file_url" is not null)
);
--> statement-breakpoint
ALTER TABLE "product_assets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "product_certifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"standard" text NOT NULL,
	"status" "certification_status" DEFAULT 'pending' NOT NULL,
	"document_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_certifications_product_standard_uq" UNIQUE("product_id","standard"),
	CONSTRAINT "product_certifications_document_ck" CHECK ("product_certifications"."status" <> 'certified' or "product_certifications"."document_url" is not null)
);
--> statement-breakpoint
ALTER TABLE "product_certifications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "product_com" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"accepts" boolean DEFAULT false NOT NULL,
	"min_yards" numeric(6, 2),
	"extra_lead_time_days" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_com_product_uq" UNIQUE("product_id"),
	CONSTRAINT "product_com_min_yards_ck" CHECK ("product_com"."min_yards" is null or "product_com"."min_yards" > 0)
);
--> statement-breakpoint
ALTER TABLE "product_com" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "product_specs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"status" "data_status" DEFAULT 'pending' NOT NULL,
	"pending_fields" text[] DEFAULT '{}'::text[] NOT NULL,
	"dimensions_json" jsonb,
	"materials_json" jsonb,
	"warranty_years" integer,
	"country_of_origin" char(2),
	"moq" integer,
	"packaging_json" jsonb,
	"installation_required" boolean,
	"care_notes" text,
	"weight_capacity_lbs" integer,
	"adjustable_height_range" jsonb,
	"cable_management" boolean,
	"cable_management_type" text,
	"quickship" boolean,
	"quickship_lead_time_days" integer,
	"baa_taa_compliant" boolean,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_specs_product_uq" UNIQUE("product_id"),
	CONSTRAINT "product_specs_complete_ck" CHECK ("product_specs"."status" = 'pending' or (
        cardinality("product_specs"."pending_fields") = 0
        and "product_specs"."dimensions_json" is not null
        and "product_specs"."materials_json" is not null
        and "product_specs"."warranty_years" is not null
        and "product_specs"."country_of_origin" is not null
        and "product_specs"."installation_required" is not null
        and "product_specs"."cable_management" is not null
        and "product_specs"."quickship" is not null
        and "product_specs"."baa_taa_compliant" is not null
      )),
	CONSTRAINT "product_specs_quickship_ck" CHECK ("product_specs"."quickship" is not true or "product_specs"."quickship_lead_time_days" is not null),
	CONSTRAINT "product_specs_cable_type_ck" CHECK ("product_specs"."cable_management" is not false or "product_specs"."cable_management_type" is null)
);
--> statement-breakpoint
ALTER TABLE "product_specs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "product_variants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"options_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"price_delta" numeric(12, 2) DEFAULT '0' NOT NULL,
	"image_url" text,
	"available" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_variants_tenant_product_id_uq" UNIQUE("tenant_id","product_id","id")
);
--> statement-breakpoint
ALTER TABLE "product_variants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"sku" text NOT NULL,
	"name" text NOT NULL,
	"office_category" text NOT NULL,
	"type" text,
	"style" text,
	"collection_code" text,
	"base_price" numeric(12, 2) NOT NULL,
	"currency" char(3) DEFAULT 'USD' NOT NULL,
	"enterprise_threshold" integer DEFAULT 10 NOT NULL,
	"availability" "product_availability" DEFAULT 'made_to_order' NOT NULL,
	"lead_time_weeks" integer,
	"availability_updated_at" timestamp with time zone,
	"made_to_measure" boolean DEFAULT false NOT NULL,
	"status" "product_status" DEFAULT 'draft' NOT NULL,
	"direct_purchase_enabled" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "products_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "products_base_price_ck" CHECK ("products"."base_price" >= 0),
	CONSTRAINT "products_currency_ck" CHECK ("products"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "products_enterprise_threshold_ck" CHECK ("products"."enterprise_threshold" > 0),
	CONSTRAINT "products_lead_time_ck" CHECK ("products"."lead_time_weeks" is null or "products"."lead_time_weeks" >= 0)
);
--> statement-breakpoint
ALTER TABLE "products" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "quote_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"quote_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"variant_id" uuid,
	"quantity" integer NOT NULL,
	"unit_price" numeric(12, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quote_items_quantity_ck" CHECK ("quote_items"."quantity" > 0),
	CONSTRAINT "quote_items_unit_price_ck" CHECK ("quote_items"."unit_price" >= 0)
);
--> statement-breakpoint
ALTER TABLE "quote_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "quotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"designer_id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"dealer_id" uuid,
	"status" "quote_status" DEFAULT 'draft' NOT NULL,
	"total" numeric(12, 2) DEFAULT '0' NOT NULL,
	"currency" char(3) DEFAULT 'USD' NOT NULL,
	"payload_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"formats_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quotes_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "quotes_total_ck" CHECK ("quotes"."total" >= 0),
	CONSTRAINT "quotes_currency_ck" CHECK ("quotes"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "quotes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "image_generations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"designer_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"variant_hash" text NOT NULL,
	"provider" text NOT NULL,
	"cost_usd" numeric(10, 4) DEFAULT '0' NOT NULL,
	"cached" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "image_generations_cost_ck" CHECK ("image_generations"."cost_usd" >= 0)
);
--> statement-breakpoint
ALTER TABLE "image_generations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "product_embeddings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"variant_id" uuid,
	"image_url" text NOT NULL,
	"embedding" vector(1024) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "product_embeddings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sessions_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"designer_id" uuid NOT NULL,
	"month" date NOT NULL,
	"sessions_used" integer DEFAULT 0 NOT NULL,
	"regenerations_used" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_usage_designer_month_uq" UNIQUE("designer_id","month"),
	CONSTRAINT "sessions_usage_month_ck" CHECK ("sessions_usage"."month" = date_trunc('month', "sessions_usage"."month")::date),
	CONSTRAINT "sessions_usage_counts_ck" CHECK ("sessions_usage"."sessions_used" >= 0 and "sessions_usage"."regenerations_used" >= 0)
);
--> statement-breakpoint
ALTER TABLE "sessions_usage" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "addon_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"addon_type" "addon_type" NOT NULL,
	"status" "addon_status" DEFAULT 'requested' NOT NULL,
	"stripe_payment_id" text,
	"stripe_price_id" text,
	"amount_cents" integer NOT NULL,
	"currency" char(3) DEFAULT 'USD' NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"paid_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"assigned_to" uuid,
	"notes" text,
	CONSTRAINT "addon_requests_stripe_payment_id_uq" UNIQUE("stripe_payment_id"),
	CONSTRAINT "addon_requests_amount_ck" CHECK ("addon_requests"."amount_cents" >= 0),
	CONSTRAINT "addon_requests_currency_ck" CHECK ("addon_requests"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "addon_requests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "session_purchases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"designer_id" uuid NOT NULL,
	"stripe_payment_id" text NOT NULL,
	"sessions_added" integer NOT NULL,
	"amount_cents" integer NOT NULL,
	"currency" char(3) DEFAULT 'USD' NOT NULL,
	"purchased_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_purchases_stripe_payment_id_uq" UNIQUE("stripe_payment_id"),
	CONSTRAINT "session_purchases_sessions_ck" CHECK ("session_purchases"."sessions_added" > 0),
	CONSTRAINT "session_purchases_amount_ck" CHECK ("session_purchases"."amount_cents" >= 0),
	CONSTRAINT "session_purchases_currency_ck" CHECK ("session_purchases"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "session_purchases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "stripe_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"stripe_event_id" text NOT NULL,
	"event_type" text NOT NULL,
	"payload_json" jsonb NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	CONSTRAINT "stripe_events_stripe_event_id_uq" UNIQUE("stripe_event_id")
);
--> statement-breakpoint
ALTER TABLE "stripe_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"actor_id" uuid,
	"action" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text,
	"metadata_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "designer_links" ADD CONSTRAINT "designer_links_designer_fk" FOREIGN KEY ("designer_id") REFERENCES "public"."designers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "designer_links" ADD CONSTRAINT "designer_links_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "designer_links" ADD CONSTRAINT "designer_links_approved_by_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "designers" ADD CONSTRAINT "designers_user_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_changes" ADD CONSTRAINT "catalog_changes_version_fk" FOREIGN KEY ("tenant_id","version_id") REFERENCES "public"."catalog_versions"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_changes" ADD CONSTRAINT "catalog_changes_product_fk" FOREIGN KEY ("tenant_id","product_id") REFERENCES "public"."products"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD CONSTRAINT "catalog_versions_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_assets" ADD CONSTRAINT "product_assets_product_fk" FOREIGN KEY ("tenant_id","product_id") REFERENCES "public"."products"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_certifications" ADD CONSTRAINT "product_certifications_product_fk" FOREIGN KEY ("tenant_id","product_id") REFERENCES "public"."products"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_certifications" ADD CONSTRAINT "product_certifications_standard_fk" FOREIGN KEY ("standard") REFERENCES "public"."certification_standards"("code") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "product_com" ADD CONSTRAINT "product_com_product_fk" FOREIGN KEY ("tenant_id","product_id") REFERENCES "public"."products"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_specs" ADD CONSTRAINT "product_specs_product_fk" FOREIGN KEY ("tenant_id","product_id") REFERENCES "public"."products"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_product_fk" FOREIGN KEY ("tenant_id","product_id") REFERENCES "public"."products"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_office_category_fk" FOREIGN KEY ("office_category") REFERENCES "public"."office_categories"("code") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quote_items" ADD CONSTRAINT "quote_items_quote_fk" FOREIGN KEY ("tenant_id","quote_id") REFERENCES "public"."quotes"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_items" ADD CONSTRAINT "quote_items_product_fk" FOREIGN KEY ("tenant_id","product_id") REFERENCES "public"."products"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_items" ADD CONSTRAINT "quote_items_variant_fk" FOREIGN KEY ("tenant_id","product_id","variant_id") REFERENCES "public"."product_variants"("tenant_id","product_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_designer_fk" FOREIGN KEY ("designer_id") REFERENCES "public"."designers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_dealer_fk" FOREIGN KEY ("dealer_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "image_generations" ADD CONSTRAINT "image_generations_designer_fk" FOREIGN KEY ("designer_id") REFERENCES "public"."designers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "image_generations" ADD CONSTRAINT "image_generations_product_fk" FOREIGN KEY ("tenant_id","product_id") REFERENCES "public"."products"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_embeddings" ADD CONSTRAINT "product_embeddings_product_fk" FOREIGN KEY ("tenant_id","product_id") REFERENCES "public"."products"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_embeddings" ADD CONSTRAINT "product_embeddings_variant_fk" FOREIGN KEY ("tenant_id","product_id","variant_id") REFERENCES "public"."product_variants"("tenant_id","product_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions_usage" ADD CONSTRAINT "sessions_usage_designer_fk" FOREIGN KEY ("designer_id") REFERENCES "public"."designers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "addon_requests" ADD CONSTRAINT "addon_requests_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "addon_requests" ADD CONSTRAINT "addon_requests_assigned_to_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_purchases" ADD CONSTRAINT "session_purchases_designer_fk" FOREIGN KEY ("designer_id") REFERENCES "public"."designers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "designer_links_tenant_status_idx" ON "designer_links" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_lower_uq" ON "users" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX "users_tenant_role_idx" ON "users" USING btree ("tenant_id","role");--> statement-breakpoint
CREATE INDEX "catalog_changes_tenant_version_idx" ON "catalog_changes" USING btree ("tenant_id","version_id");--> statement-breakpoint
CREATE INDEX "catalog_changes_tenant_status_idx" ON "catalog_changes" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "catalog_versions_tenant_created_idx" ON "catalog_versions" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "product_assets_tenant_product_idx" ON "product_assets" USING btree ("tenant_id","product_id");--> statement-breakpoint
CREATE INDEX "product_certifications_tenant_product_idx" ON "product_certifications" USING btree ("tenant_id","product_id");--> statement-breakpoint
CREATE INDEX "product_com_tenant_product_idx" ON "product_com" USING btree ("tenant_id","product_id");--> statement-breakpoint
CREATE INDEX "product_specs_tenant_status_idx" ON "product_specs" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "product_variants_tenant_product_idx" ON "product_variants" USING btree ("tenant_id","product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "products_tenant_sku_live_uq" ON "products" USING btree ("tenant_id","sku") WHERE "products"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "products_tenant_category_idx" ON "products" USING btree ("tenant_id","office_category");--> statement-breakpoint
CREATE INDEX "products_tenant_status_idx" ON "products" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "quote_items_tenant_quote_idx" ON "quote_items" USING btree ("tenant_id","quote_id");--> statement-breakpoint
CREATE INDEX "quotes_tenant_designer_idx" ON "quotes" USING btree ("tenant_id","designer_id");--> statement-breakpoint
CREATE INDEX "quotes_tenant_status_idx" ON "quotes" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "image_generations_tenant_product_idx" ON "image_generations" USING btree ("tenant_id","product_id");--> statement-breakpoint
CREATE INDEX "image_generations_designer_created_idx" ON "image_generations" USING btree ("designer_id","created_at");--> statement-breakpoint
CREATE INDEX "product_embeddings_tenant_product_idx" ON "product_embeddings" USING btree ("tenant_id","product_id");--> statement-breakpoint
CREATE INDEX "product_embeddings_embedding_hnsw_idx" ON "product_embeddings" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "addon_requests_tenant_status_idx" ON "addon_requests" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "session_purchases_designer_idx" ON "session_purchases" USING btree ("designer_id","purchased_at");--> statement-breakpoint
CREATE INDEX "stripe_events_type_received_idx" ON "stripe_events" USING btree ("event_type","received_at");--> statement-breakpoint
CREATE INDEX "audit_log_tenant_created_idx" ON "audit_log" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_log_target_idx" ON "audit_log" USING btree ("target_type","target_id");