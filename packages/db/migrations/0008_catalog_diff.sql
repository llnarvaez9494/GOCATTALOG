-- Prompt 09: actualización de catálogo con diferencias (nuevo / modificado / descontinuado /
-- sin cambios), anomalías y deshacer. catalog_changes pasa a ser el historial por campo.
CREATE TYPE "public"."catalog_change_kind" AS ENUM('new', 'modified', 'discontinued', 'unchanged');--> statement-breakpoint
ALTER TABLE "catalog_import_items" DROP CONSTRAINT "catalog_import_items_approved_ck";--> statement-breakpoint
ALTER TABLE "catalog_changes" ADD COLUMN "item_id" uuid;--> statement-breakpoint
ALTER TABLE "catalog_changes" ADD COLUMN "reverted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "catalog_changes" ADD COLUMN "reverted_by" uuid;--> statement-breakpoint
ALTER TABLE "catalog_import_items" ADD COLUMN "change_kind" "catalog_change_kind" DEFAULT 'new' NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog_import_items" ADD COLUMN "changes" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog_import_items" ADD COLUMN "anomalies" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog_import_items" ADD COLUMN "present_fields" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog_import_items" ADD COLUMN "base_snapshot" jsonb;--> statement-breakpoint
ALTER TABLE "catalog_import_items" ADD COLUMN "base_product_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "catalog_import_items" ADD COLUMN "applied_product_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "catalog_import_items" ADD COLUMN "reverted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "catalog_import_items" ADD COLUMN "reverted_by" uuid;--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD COLUMN "scope" text DEFAULT 'partial' NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD COLUMN "rolled_back_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD COLUMN "rolled_back_by" uuid;--> statement-breakpoint
ALTER TABLE "catalog_import_items" ADD CONSTRAINT "catalog_import_items_tenant_id_uq" UNIQUE("tenant_id","id");--> statement-breakpoint
ALTER TABLE "catalog_changes" ADD CONSTRAINT "catalog_changes_item_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."catalog_import_items"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_changes" ADD CONSTRAINT "catalog_changes_reverted_by_fk" FOREIGN KEY ("reverted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_import_items" ADD CONSTRAINT "catalog_import_items_reverted_by_fk" FOREIGN KEY ("reverted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD CONSTRAINT "catalog_versions_rolled_back_by_fk" FOREIGN KEY ("rolled_back_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "catalog_changes_tenant_item_idx" ON "catalog_changes" USING btree ("tenant_id","item_id");--> statement-breakpoint
CREATE INDEX "catalog_import_items_tenant_product_idx" ON "catalog_import_items" USING btree ("tenant_id","product_id");--> statement-breakpoint
ALTER TABLE "catalog_changes" ADD CONSTRAINT "catalog_changes_reverted_ck" CHECK ("catalog_changes"."reverted_at" is null or "catalog_changes"."status" = 'applied');--> statement-breakpoint
ALTER TABLE "catalog_import_items" ADD CONSTRAINT "catalog_import_items_kind_product_ck" CHECK ("catalog_import_items"."change_kind" = 'new' or "catalog_import_items"."product_id" is not null);--> statement-breakpoint
ALTER TABLE "catalog_import_items" ADD CONSTRAINT "catalog_import_items_new_product_ck" CHECK ("catalog_import_items"."change_kind" <> 'new' or "catalog_import_items"."status" = 'approved' or "catalog_import_items"."product_id" is null);--> statement-breakpoint
ALTER TABLE "catalog_import_items" ADD CONSTRAINT "catalog_import_items_base_ck" CHECK ("catalog_import_items"."change_kind" = 'new' or ("catalog_import_items"."base_snapshot" is not null and "catalog_import_items"."base_product_updated_at" is not null));--> statement-breakpoint
ALTER TABLE "catalog_import_items" ADD CONSTRAINT "catalog_import_items_reverted_ck" CHECK ("catalog_import_items"."reverted_at" is null or "catalog_import_items"."status" = 'approved');--> statement-breakpoint
-- Los ítems ya aprobados (Prompt 08) no tenían applied_product_updated_at: se toma decided_at.
-- Va antes del nuevo CHECK de aprobados.
UPDATE "catalog_import_items" SET "applied_product_updated_at" = "decided_at" WHERE "status" = 'approved';--> statement-breakpoint
ALTER TABLE "catalog_import_items" ADD CONSTRAINT "catalog_import_items_approved_ck" CHECK ("catalog_import_items"."status" <> 'approved' or ("catalog_import_items"."product_id" is not null and "catalog_import_items"."applied_product_updated_at" is not null));--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD CONSTRAINT "catalog_versions_scope_ck" CHECK ("catalog_versions"."scope" in ('full', 'partial'));--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD CONSTRAINT "catalog_versions_rolled_back_ck" CHECK ("catalog_versions"."rolled_back_at" is null or "catalog_versions"."status" = 'ready');