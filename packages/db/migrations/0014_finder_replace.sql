CREATE TABLE "finder_renders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"designer_id" uuid NOT NULL,
	"attempt" smallint NOT NULL,
	"status" text NOT NULL,
	"storage_key" text,
	"width" integer,
	"height" integer,
	"provider" text,
	"cost_usd" numeric(10, 4) DEFAULT '0' NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"saved_at" timestamp with time zone,
	CONSTRAINT "finder_renders_session_attempt_uq" UNIQUE("session_id","attempt"),
	CONSTRAINT "finder_renders_storage_key_uq" UNIQUE("storage_key"),
	CONSTRAINT "finder_renders_status_ck" CHECK ("finder_renders"."status" IN ('running', 'succeeded', 'failed')),
	CONSTRAINT "finder_renders_succeeded_ck" CHECK ("finder_renders"."status" <> 'succeeded' OR "finder_renders"."storage_key" IS NOT NULL),
	CONSTRAINT "finder_renders_saved_ck" CHECK ("finder_renders"."saved_at" IS NULL OR "finder_renders"."status" = 'succeeded'),
	CONSTRAINT "finder_renders_attempt_ck" CHECK ("finder_renders"."attempt" >= 0)
);
--> statement-breakpoint
ALTER TABLE "finder_renders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "finder_replace_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"designer_id" uuid NOT NULL,
	"photo_id" uuid NOT NULL,
	"object_id" text NOT NULL,
	"object_label" text NOT NULL,
	"office_category" text NOT NULL,
	"box" jsonb NOT NULL,
	"product_id" uuid NOT NULL,
	"variant_id" uuid,
	"regenerations_used" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finder_replace_sessions_target_uq" UNIQUE NULLS NOT DISTINCT("designer_id","photo_id","object_id","product_id","variant_id"),
	CONSTRAINT "finder_replace_sessions_regenerations_ck" CHECK ("finder_replace_sessions"."regenerations_used" >= 0)
);
--> statement-breakpoint
ALTER TABLE "finder_replace_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "finder_renders" ADD CONSTRAINT "finder_renders_session_fk" FOREIGN KEY ("session_id") REFERENCES "public"."finder_replace_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finder_renders" ADD CONSTRAINT "finder_renders_designer_fk" FOREIGN KEY ("designer_id") REFERENCES "public"."designers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finder_replace_sessions" ADD CONSTRAINT "finder_replace_sessions_designer_fk" FOREIGN KEY ("designer_id") REFERENCES "public"."designers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finder_replace_sessions" ADD CONSTRAINT "finder_replace_sessions_photo_fk" FOREIGN KEY ("photo_id") REFERENCES "public"."space_photos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finder_replace_sessions" ADD CONSTRAINT "finder_replace_sessions_product_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finder_replace_sessions" ADD CONSTRAINT "finder_replace_sessions_variant_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finder_replace_sessions" ADD CONSTRAINT "finder_replace_sessions_category_fk" FOREIGN KEY ("office_category") REFERENCES "public"."office_categories"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "finder_renders_designer_saved_idx" ON "finder_renders" USING btree ("designer_id","saved_at");--> statement-breakpoint
CREATE INDEX "finder_replace_sessions_photo_idx" ON "finder_replace_sessions" USING btree ("photo_id");