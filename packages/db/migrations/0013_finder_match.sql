CREATE TABLE "finder_match_queries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"designer_id" uuid NOT NULL,
	"photo_id" uuid NOT NULL,
	"object_id" text NOT NULL,
	"office_category" text NOT NULL,
	"label" text NOT NULL,
	"embedding" vector(1024) NOT NULL,
	"provider" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "finder_match_queries_expiry_ck" CHECK ("finder_match_queries"."expires_at" > "finder_match_queries"."created_at")
);
--> statement-breakpoint
ALTER TABLE "finder_match_queries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "image_generations" DROP CONSTRAINT "image_generations_operation_ck";--> statement-breakpoint
ALTER TABLE "finder_match_queries" ADD CONSTRAINT "finder_match_queries_designer_fk" FOREIGN KEY ("designer_id") REFERENCES "public"."designers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finder_match_queries" ADD CONSTRAINT "finder_match_queries_photo_fk" FOREIGN KEY ("photo_id") REFERENCES "public"."space_photos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finder_match_queries" ADD CONSTRAINT "finder_match_queries_category_fk" FOREIGN KEY ("office_category") REFERENCES "public"."office_categories"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "finder_match_queries_designer_created_idx" ON "finder_match_queries" USING btree ("designer_id","created_at");--> statement-breakpoint
CREATE INDEX "finder_match_queries_expires_idx" ON "finder_match_queries" USING btree ("expires_at");--> statement-breakpoint
ALTER TABLE "image_generations" ADD CONSTRAINT "image_generations_operation_ck" CHECK ("image_generations"."operation" IN ('detect_objects', 'segment_object', 'replace_object', 'chat_edit', 'embed_image'));