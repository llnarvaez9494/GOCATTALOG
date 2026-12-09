CREATE TYPE "public"."catalog_import_item_status" AS ENUM('pending', 'approved', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."catalog_version_status" AS ENUM('processing', 'ready', 'failed');--> statement-breakpoint
CREATE TABLE "catalog_import_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"sort" integer NOT NULL,
	"source_ref" jsonb NOT NULL,
	"source_excerpt" text,
	"data" jsonb NOT NULL,
	"detected_certifications" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"warnings" text[] DEFAULT '{}'::text[] NOT NULL,
	"status" "catalog_import_item_status" DEFAULT 'pending' NOT NULL,
	"product_id" uuid,
	"error" text,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "catalog_import_items_version_sort_uq" UNIQUE("version_id","sort"),
	CONSTRAINT "catalog_import_items_approved_ck" CHECK (("catalog_import_items"."status" = 'approved') = ("catalog_import_items"."product_id" is not null)),
	CONSTRAINT "catalog_import_items_decided_ck" CHECK ("catalog_import_items"."status" = 'pending' or "catalog_import_items"."decided_at" is not null),
	CONSTRAINT "catalog_import_items_sort_ck" CHECK ("catalog_import_items"."sort" >= 0)
);
--> statement-breakpoint
ALTER TABLE "catalog_import_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD COLUMN "status" "catalog_version_status" DEFAULT 'processing' NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD COLUMN "stage" text DEFAULT 'queued' NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD COLUMN "progress" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD COLUMN "file_name" text;--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD COLUMN "file_kind" text;--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD COLUMN "file_size_bytes" integer;--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD COLUMN "failure_reason" text;--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD COLUMN "failure_detail" text;--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD COLUMN "item_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD COLUMN "extractor" text;--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD COLUMN "extraction_cost_usd" numeric(10, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD COLUMN "attempts" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD COLUMN "started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD COLUMN "finished_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
-- Las versiones anteriores a la importación (sin estado) ya estaban cargadas: quedan "ready".
-- Va antes de los CHECK para que cumplan catalog_versions_finished_ck.
UPDATE "catalog_versions" SET "status" = 'ready', "stage" = 'done', "progress" = 100, "finished_at" = "created_at" WHERE "status" = 'processing';--> statement-breakpoint
ALTER TABLE "catalog_import_items" ADD CONSTRAINT "catalog_import_items_version_fk" FOREIGN KEY ("tenant_id","version_id") REFERENCES "public"."catalog_versions"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_import_items" ADD CONSTRAINT "catalog_import_items_product_fk" FOREIGN KEY ("tenant_id","product_id") REFERENCES "public"."products"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_import_items" ADD CONSTRAINT "catalog_import_items_decided_by_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "catalog_import_items_tenant_version_idx" ON "catalog_import_items" USING btree ("tenant_id","version_id","status");--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD CONSTRAINT "catalog_versions_created_by_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "catalog_versions_tenant_status_idx" ON "catalog_versions" USING btree ("tenant_id","status");--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD CONSTRAINT "catalog_versions_file_kind_ck" CHECK ("catalog_versions"."file_kind" is null or "catalog_versions"."file_kind" in ('xlsx', 'csv', 'pdf'));--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD CONSTRAINT "catalog_versions_stage_ck" CHECK ("catalog_versions"."stage" in ('queued', 'reading', 'extracting', 'saving', 'done'));--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD CONSTRAINT "catalog_versions_progress_ck" CHECK ("catalog_versions"."progress" between 0 and 100);--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD CONSTRAINT "catalog_versions_failure_ck" CHECK (("catalog_versions"."status" = 'failed') = ("catalog_versions"."failure_reason" is not null));--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD CONSTRAINT "catalog_versions_failure_reason_ck" CHECK ("catalog_versions"."failure_reason" is null or "catalog_versions"."failure_reason" in ('corrupt_file', 'encrypted_pdf', 'no_text', 'unrecognized_columns', 'no_products', 'too_many_rows', 'file_missing', 'extraction_unavailable', 'timeout', 'queue_unavailable', 'internal_error'));--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD CONSTRAINT "catalog_versions_finished_ck" CHECK ("catalog_versions"."status" = 'processing' or "catalog_versions"."finished_at" is not null);--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD CONSTRAINT "catalog_versions_cost_ck" CHECK ("catalog_versions"."extraction_cost_usd" >= 0);