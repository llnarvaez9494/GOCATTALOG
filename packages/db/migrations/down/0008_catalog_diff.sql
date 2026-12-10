-- DOWN de 0008_catalog_diff. Pérdida de datos documentada: se pierden las diferencias
-- (tipo, cambios, anomalías, foto del producto), el alcance de cada versión, las marcas de
-- "deshecho" y el enlace historial → ítem. Las filas sintéticas de descontinuados se borran.
-- Los cambios ya aplicados a productos quedan como están.
ALTER TABLE "catalog_changes" DROP CONSTRAINT "catalog_changes_item_fk";--> statement-breakpoint
ALTER TABLE "catalog_changes" DROP CONSTRAINT "catalog_changes_reverted_by_fk";--> statement-breakpoint
ALTER TABLE "catalog_changes" DROP CONSTRAINT "catalog_changes_reverted_ck";--> statement-breakpoint
DROP INDEX "catalog_changes_tenant_item_idx";--> statement-breakpoint
ALTER TABLE "catalog_changes" DROP COLUMN "item_id";--> statement-breakpoint
ALTER TABLE "catalog_changes" DROP COLUMN "reverted_at";--> statement-breakpoint
ALTER TABLE "catalog_changes" DROP COLUMN "reverted_by";--> statement-breakpoint
DELETE FROM "catalog_import_items" WHERE "change_kind" = 'discontinued';--> statement-breakpoint
UPDATE "catalog_import_items" SET "product_id" = null WHERE "status" <> 'approved';--> statement-breakpoint
ALTER TABLE "catalog_import_items" DROP CONSTRAINT "catalog_import_items_approved_ck";--> statement-breakpoint
ALTER TABLE "catalog_import_items" DROP CONSTRAINT "catalog_import_items_kind_product_ck";--> statement-breakpoint
ALTER TABLE "catalog_import_items" DROP CONSTRAINT "catalog_import_items_new_product_ck";--> statement-breakpoint
ALTER TABLE "catalog_import_items" DROP CONSTRAINT "catalog_import_items_base_ck";--> statement-breakpoint
ALTER TABLE "catalog_import_items" DROP CONSTRAINT "catalog_import_items_reverted_ck";--> statement-breakpoint
ALTER TABLE "catalog_import_items" DROP CONSTRAINT "catalog_import_items_reverted_by_fk";--> statement-breakpoint
ALTER TABLE "catalog_import_items" DROP CONSTRAINT "catalog_import_items_tenant_id_uq";--> statement-breakpoint
DROP INDEX "catalog_import_items_tenant_product_idx";--> statement-breakpoint
ALTER TABLE "catalog_import_items" DROP COLUMN "change_kind";--> statement-breakpoint
ALTER TABLE "catalog_import_items" DROP COLUMN "changes";--> statement-breakpoint
ALTER TABLE "catalog_import_items" DROP COLUMN "anomalies";--> statement-breakpoint
ALTER TABLE "catalog_import_items" DROP COLUMN "present_fields";--> statement-breakpoint
ALTER TABLE "catalog_import_items" DROP COLUMN "base_snapshot";--> statement-breakpoint
ALTER TABLE "catalog_import_items" DROP COLUMN "base_product_updated_at";--> statement-breakpoint
ALTER TABLE "catalog_import_items" DROP COLUMN "applied_product_updated_at";--> statement-breakpoint
ALTER TABLE "catalog_import_items" DROP COLUMN "reverted_at";--> statement-breakpoint
ALTER TABLE "catalog_import_items" DROP COLUMN "reverted_by";--> statement-breakpoint
ALTER TABLE "catalog_import_items" ADD CONSTRAINT "catalog_import_items_approved_ck" CHECK (("catalog_import_items"."status" = 'approved') = ("catalog_import_items"."product_id" is not null));--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP CONSTRAINT "catalog_versions_rolled_back_by_fk";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP CONSTRAINT "catalog_versions_scope_ck";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP CONSTRAINT "catalog_versions_rolled_back_ck";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP COLUMN "scope";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP COLUMN "rolled_back_at";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP COLUMN "rolled_back_by";--> statement-breakpoint
DROP TYPE "public"."catalog_change_kind";
