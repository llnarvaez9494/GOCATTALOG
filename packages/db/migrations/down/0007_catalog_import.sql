-- DOWN de 0007_catalog_import. Pérdida de datos documentada: se borra la bandeja de
-- propuestas (catalog_import_items) y los metadatos de importación de catalog_versions
-- (estado, archivo, progreso, motivo de falla, costo). Los productos ya aprobados quedan.
DROP TABLE "catalog_import_items";--> statement-breakpoint
DROP INDEX "catalog_versions_tenant_status_idx";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP CONSTRAINT "catalog_versions_created_by_fk";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP CONSTRAINT "catalog_versions_file_kind_ck";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP CONSTRAINT "catalog_versions_stage_ck";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP CONSTRAINT "catalog_versions_progress_ck";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP CONSTRAINT "catalog_versions_failure_ck";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP CONSTRAINT "catalog_versions_failure_reason_ck";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP CONSTRAINT "catalog_versions_finished_ck";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP CONSTRAINT "catalog_versions_cost_ck";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP COLUMN "status";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP COLUMN "stage";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP COLUMN "progress";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP COLUMN "file_name";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP COLUMN "file_kind";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP COLUMN "file_size_bytes";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP COLUMN "created_by";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP COLUMN "failure_reason";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP COLUMN "failure_detail";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP COLUMN "item_count";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP COLUMN "extractor";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP COLUMN "extraction_cost_usd";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP COLUMN "attempts";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP COLUMN "started_at";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP COLUMN "finished_at";--> statement-breakpoint
ALTER TABLE "catalog_versions" DROP COLUMN "updated_at";--> statement-breakpoint
DROP TYPE "public"."catalog_import_item_status";--> statement-breakpoint
DROP TYPE "public"."catalog_version_status";
