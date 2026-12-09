CREATE TABLE "asset_types" (
	"code" text PRIMARY KEY NOT NULL,
	"group_code" text NOT NULL,
	"label" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "asset_types_group_ck" CHECK ("asset_types"."group_code" in ('technical', 'commercial', 'sustainability', 'manuals', 'marketing', 'visual'))
);
--> statement-breakpoint
ALTER TABLE "asset_types" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- Tipos base (deben coincidir con ASSET_TYPE_ROWS en src/schema/reference.ts).
INSERT INTO "asset_types" ("code", "group_code", "label", "sort_order") VALUES
  ('dwg', 'technical', 'AutoCAD 2D (DWG)', 1),
  ('dwg_3d', 'technical', 'AutoCAD 3D (DWG)', 2),
  ('revit', 'technical', 'Revit', 3),
  ('sketchup', 'technical', 'SketchUp', 4),
  ('bim', 'technical', 'BIM (IFC)', 5),
  ('cet', 'technical', 'CET Designer', 6),
  ('tear_sheet', 'commercial', 'Tear sheet (sin precio)', 7),
  ('price_list', 'commercial', 'Price list', 8),
  ('com_col_form', 'commercial', 'COM/COL form', 9),
  ('freight_program', 'commercial', 'Freight program', 10),
  ('warranty', 'commercial', 'Warranty', 11),
  ('epd', 'sustainability', 'EPD', 12),
  ('sustainability_cert', 'sustainability', 'Certificaciones (Greenguard, LEVEL)', 13),
  ('recycling_instructions', 'sustainability', 'Instrucciones de reciclaje', 14),
  ('manual', 'manuals', 'User manual', 15),
  ('disassembly_instructions', 'manuals', 'Disassembly instructions', 16),
  ('hi_res_images', 'marketing', 'Hi-res images', 17),
  ('presentation', 'marketing', 'Digital presentation', 18),
  ('video', 'marketing', 'Video', 19),
  ('white_bg_photo', 'visual', 'Foto fondo blanco', 20),
  ('3d_model', 'visual', 'Modelo 3D', 21)
ON CONFLICT ("code") DO NOTHING;--> statement-breakpoint
ALTER TABLE "product_specs" DROP CONSTRAINT "product_specs_complete_ck";--> statement-breakpoint
ALTER TABLE "product_assets" ALTER COLUMN "type" SET DATA TYPE text USING "type"::text;--> statement-breakpoint
ALTER TABLE "product_specs" ADD COLUMN "terms" text;--> statement-breakpoint
ALTER TABLE "product_specs" ALTER COLUMN "pending_fields" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "product_specs" drop column "pending_fields";--> statement-breakpoint
ALTER TABLE "product_specs" ADD COLUMN "pending_fields" text[] GENERATED ALWAYS AS (array_remove(ARRAY[CASE WHEN "dimensions_json" IS NULL THEN 'dimensions_json' END, CASE WHEN "materials_json" IS NULL THEN 'materials_json' END, CASE WHEN "warranty_years" IS NULL THEN 'warranty_years' END, CASE WHEN "country_of_origin" IS NULL THEN 'country_of_origin' END, CASE WHEN "moq" IS NULL THEN 'moq' END, CASE WHEN "packaging_json" IS NULL THEN 'packaging_json' END, CASE WHEN "installation_required" IS NULL THEN 'installation_required' END, CASE WHEN "care_notes" IS NULL THEN 'care_notes' END, CASE WHEN "weight_capacity_lbs" IS NULL THEN 'weight_capacity_lbs' END, CASE WHEN "adjustable_height_range" IS NULL THEN 'adjustable_height_range' END, CASE WHEN "cable_management" IS NULL THEN 'cable_management' END, CASE WHEN "cable_management" IS TRUE AND "cable_management_type" IS NULL THEN 'cable_management_type' END, CASE WHEN "quickship" IS NULL THEN 'quickship' END, CASE WHEN "baa_taa_compliant" IS NULL THEN 'baa_taa_compliant' END, CASE WHEN "terms" IS NULL THEN 'terms' END]::text[], NULL)) STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "product_assets" ADD COLUMN "file_name" text;--> statement-breakpoint
ALTER TABLE "product_assets" ADD COLUMN "effective_date" date;--> statement-breakpoint
ALTER TABLE "product_assets" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "product_com" ADD COLUMN "swatches_json" jsonb;--> statement-breakpoint
ALTER TABLE "product_com" ADD COLUMN "pending_fields" text[] GENERATED ALWAYS AS (array_remove(ARRAY[CASE WHEN "swatches_json" IS NULL THEN 'swatches_json' END, CASE WHEN "accepts" AND "min_yards" IS NULL THEN 'min_yards' END, CASE WHEN "accepts" AND "extra_lead_time_days" IS NULL THEN 'extra_lead_time_days' END]::text[], NULL)) STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "main_image_url" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "pending_fields" text[] GENERATED ALWAYS AS (array_remove(ARRAY[CASE WHEN "type" IS NULL THEN 'type' END, CASE WHEN "style" IS NULL THEN 'style' END, CASE WHEN "collection_code" IS NULL THEN 'collection_code' END, CASE WHEN "lead_time_weeks" IS NULL THEN 'lead_time_weeks' END, CASE WHEN "main_image_url" IS NULL THEN 'main_image_url' END]::text[], NULL)) STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "product_assets" ADD CONSTRAINT "product_assets_type_fk" FOREIGN KEY ("type") REFERENCES "public"."asset_types"("code") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
CREATE UNIQUE INDEX "product_assets_tenant_product_type_uq" ON "product_assets" USING btree ("tenant_id","product_id","type");--> statement-breakpoint
ALTER TABLE "product_assets" ADD CONSTRAINT "product_assets_effective_date_ck" CHECK ("product_assets"."effective_date" is null or "product_assets"."type" = 'price_list');--> statement-breakpoint
ALTER TABLE "product_assets" ADD CONSTRAINT "product_assets_price_list_ck" CHECK ("product_assets"."type" <> 'price_list' or "product_assets"."status" <> 'available' or "product_assets"."effective_date" is not null);--> statement-breakpoint
ALTER TABLE "product_specs" ADD CONSTRAINT "product_specs_complete_ck" CHECK ("product_specs"."status" = 'pending' or (
        "product_specs"."dimensions_json" is not null
        and "product_specs"."materials_json" is not null
        and "product_specs"."warranty_years" is not null
        and "product_specs"."country_of_origin" is not null
        and "product_specs"."installation_required" is not null
        and "product_specs"."cable_management" is not null
        and "product_specs"."quickship" is not null
        and "product_specs"."baa_taa_compliant" is not null
      ));--> statement-breakpoint
DROP TYPE "public"."asset_type";--> statement-breakpoint
-- Todo producto tiene ficha técnica y fila COM (los creados en el onboarding no las tenían).
INSERT INTO "product_specs" ("tenant_id", "product_id", "status")
SELECT p."tenant_id", p."id", 'pending' FROM "products" p
WHERE NOT EXISTS (SELECT 1 FROM "product_specs" s WHERE s."product_id" = p."id");--> statement-breakpoint
INSERT INTO "product_com" ("tenant_id", "product_id")
SELECT p."tenant_id", p."id" FROM "products" p
WHERE NOT EXISTS (SELECT 1 FROM "product_com" c WHERE c."product_id" = p."id");
