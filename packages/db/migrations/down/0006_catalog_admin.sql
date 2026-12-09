-- DOWN de 0006_catalog_admin. Pérdida de datos documentada: se borran los assets de los
-- tipos nuevos (no existen en el enum asset_type original), main_image_url, terms,
-- swatches_json, file_name y effective_date. Las fichas/COM creadas por el backfill quedan
-- (son válidas en el esquema anterior). pending_fields de product_specs vuelve a ser una
-- columna normal con '{}'.
ALTER TABLE "product_com" DROP COLUMN "pending_fields";--> statement-breakpoint
ALTER TABLE "product_com" DROP COLUMN "swatches_json";--> statement-breakpoint
ALTER TABLE "product_specs" DROP CONSTRAINT "product_specs_complete_ck";--> statement-breakpoint
ALTER TABLE "product_specs" DROP COLUMN "pending_fields";--> statement-breakpoint
ALTER TABLE "product_specs" ADD COLUMN "pending_fields" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "product_specs" DROP COLUMN "terms";--> statement-breakpoint
ALTER TABLE "product_specs" ADD CONSTRAINT "product_specs_complete_ck" CHECK ("product_specs"."status" = 'pending' or (
        cardinality("product_specs"."pending_fields") = 0
        and "product_specs"."dimensions_json" is not null
        and "product_specs"."materials_json" is not null
        and "product_specs"."warranty_years" is not null
        and "product_specs"."country_of_origin" is not null
        and "product_specs"."installation_required" is not null
        and "product_specs"."cable_management" is not null
        and "product_specs"."quickship" is not null
        and "product_specs"."baa_taa_compliant" is not null
      ));--> statement-breakpoint
ALTER TABLE "products" DROP COLUMN "pending_fields";--> statement-breakpoint
ALTER TABLE "products" DROP COLUMN "main_image_url";--> statement-breakpoint
DELETE FROM "product_assets" WHERE "type" NOT IN ('tear_sheet', 'cet', 'revit', 'sketchup', 'dwg', 'bim', 'white_bg_photo', '3d_model', 'video', 'manual', 'presentation');--> statement-breakpoint
DROP INDEX "product_assets_tenant_product_type_uq";--> statement-breakpoint
ALTER TABLE "product_assets" DROP CONSTRAINT "product_assets_price_list_ck";--> statement-breakpoint
ALTER TABLE "product_assets" DROP CONSTRAINT "product_assets_effective_date_ck";--> statement-breakpoint
ALTER TABLE "product_assets" DROP CONSTRAINT "product_assets_type_fk";--> statement-breakpoint
ALTER TABLE "product_assets" DROP COLUMN "updated_at";--> statement-breakpoint
ALTER TABLE "product_assets" DROP COLUMN "effective_date";--> statement-breakpoint
ALTER TABLE "product_assets" DROP COLUMN "file_name";--> statement-breakpoint
CREATE TYPE "public"."asset_type" AS ENUM('tear_sheet', 'cet', 'revit', 'sketchup', 'dwg', 'bim', 'white_bg_photo', '3d_model', 'video', 'manual', 'presentation');--> statement-breakpoint
ALTER TABLE "product_assets" ALTER COLUMN "type" SET DATA TYPE "public"."asset_type" USING "type"::"public"."asset_type";--> statement-breakpoint
DROP TABLE "asset_types";
