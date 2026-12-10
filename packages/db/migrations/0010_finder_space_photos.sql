CREATE TABLE "finder_projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"designer_id" uuid NOT NULL,
	"name" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finder_projects_designer_id_uq" UNIQUE("designer_id","id"),
	CONSTRAINT "finder_projects_name_ck" CHECK ("finder_projects"."name" IS NULL OR char_length("finder_projects"."name") BETWEEN 1 AND 120),
	CONSTRAINT "finder_projects_status_ck" CHECK ("finder_projects"."status" IN ('draft', 'archived'))
);
--> statement-breakpoint
ALTER TABLE "finder_projects" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "space_photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"designer_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer,
	"width" integer,
	"height" integer,
	"original_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"uploaded_at" timestamp with time zone,
	CONSTRAINT "space_photos_storage_key_uq" UNIQUE("storage_key"),
	CONSTRAINT "space_photos_status_ck" CHECK ("space_photos"."status" IN ('pending', 'ready', 'rejected')),
	CONSTRAINT "space_photos_content_type_ck" CHECK ("space_photos"."content_type" IN ('image/jpeg', 'image/png', 'image/webp')),
	CONSTRAINT "space_photos_size_ck" CHECK ("space_photos"."size_bytes" IS NULL OR "space_photos"."size_bytes" BETWEEN 1 AND 10485760),
	CONSTRAINT "space_photos_ready_ck" CHECK ("space_photos"."status" <> 'ready' OR ("space_photos"."size_bytes" IS NOT NULL AND "space_photos"."uploaded_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "space_photos" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "finder_projects" ADD CONSTRAINT "finder_projects_designer_fk" FOREIGN KEY ("designer_id") REFERENCES "public"."designers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_photos" ADD CONSTRAINT "space_photos_project_fk" FOREIGN KEY ("designer_id","project_id") REFERENCES "public"."finder_projects"("designer_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_photos" ADD CONSTRAINT "space_photos_designer_fk" FOREIGN KEY ("designer_id") REFERENCES "public"."designers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "finder_projects_designer_created_idx" ON "finder_projects" USING btree ("designer_id","created_at");--> statement-breakpoint
CREATE INDEX "space_photos_project_created_idx" ON "space_photos" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "space_photos_designer_created_idx" ON "space_photos" USING btree ("designer_id","created_at");