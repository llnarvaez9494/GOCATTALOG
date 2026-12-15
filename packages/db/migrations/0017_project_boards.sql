CREATE TABLE "board_images" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"designer_id" uuid NOT NULL,
	"board_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer,
	"width" integer,
	"height" integer,
	"original_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"uploaded_at" timestamp with time zone,
	CONSTRAINT "board_images_storage_key_uq" UNIQUE("storage_key"),
	CONSTRAINT "board_images_status_ck" CHECK ("board_images"."status" IN ('pending', 'ready', 'rejected')),
	CONSTRAINT "board_images_content_type_ck" CHECK ("board_images"."content_type" IN ('image/jpeg', 'image/png', 'image/webp')),
	CONSTRAINT "board_images_size_ck" CHECK ("board_images"."size_bytes" IS NULL OR "board_images"."size_bytes" BETWEEN 1 AND 10485760),
	CONSTRAINT "board_images_ready_ck" CHECK ("board_images"."status" <> 'ready' OR ("board_images"."size_bytes" IS NOT NULL AND "board_images"."uploaded_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "board_images" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "board_pin_likes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pin_id" uuid NOT NULL,
	"viewer_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "board_pin_likes_viewer_uq" UNIQUE("pin_id","viewer_hash")
);
--> statement-breakpoint
ALTER TABLE "board_pin_likes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "board_pins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"board_id" uuid NOT NULL,
	"section_id" uuid,
	"type" text NOT NULL,
	"product_id" uuid,
	"variant_id" uuid,
	"render_id" uuid,
	"image_id" uuid,
	"image_url" text,
	"notes" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "board_pins_sort_ck" CHECK ("board_pins"."sort_order" >= 0),
	CONSTRAINT "board_pins_notes_ck" CHECK ("board_pins"."notes" IS NULL OR char_length("board_pins"."notes") <= 500),
	CONSTRAINT "board_pins_type_ck" CHECK (("board_pins"."type" = 'product' AND "board_pins"."product_id" IS NOT NULL AND "board_pins"."image_url" IS NOT NULL AND "board_pins"."render_id" IS NULL AND "board_pins"."image_id" IS NULL)
        OR ("board_pins"."type" = 'ai_generation' AND "board_pins"."render_id" IS NOT NULL AND "board_pins"."product_id" IS NULL AND "board_pins"."variant_id" IS NULL AND "board_pins"."image_id" IS NULL AND "board_pins"."image_url" IS NULL)
        OR ("board_pins"."type" = 'external_image' AND "board_pins"."image_id" IS NOT NULL AND "board_pins"."product_id" IS NULL AND "board_pins"."variant_id" IS NULL AND "board_pins"."render_id" IS NULL AND "board_pins"."image_url" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "board_pins" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "board_sections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"board_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sort_order" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "board_sections_board_id_uq" UNIQUE("board_id","id"),
	CONSTRAINT "board_sections_name_ck" CHECK (char_length("board_sections"."name") BETWEEN 1 AND 60),
	CONSTRAINT "board_sections_sort_ck" CHECK ("board_sections"."sort_order" >= 0)
);
--> statement-breakpoint
ALTER TABLE "board_sections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "boards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"designer_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"is_public" boolean DEFAULT false NOT NULL,
	"share_token" text NOT NULL,
	"cover_pin_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "boards_share_token_uq" UNIQUE("share_token"),
	CONSTRAINT "boards_designer_id_uq" UNIQUE("designer_id","id"),
	CONSTRAINT "boards_name_ck" CHECK (char_length("boards"."name") BETWEEN 1 AND 120),
	CONSTRAINT "boards_description_ck" CHECK ("boards"."description" IS NULL OR char_length("boards"."description") <= 1000),
	CONSTRAINT "boards_share_token_ck" CHECK ("boards"."share_token" ~ '^[A-Za-z0-9_-]{32}$')
);
--> statement-breakpoint
ALTER TABLE "boards" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "board_images" ADD CONSTRAINT "board_images_board_fk" FOREIGN KEY ("designer_id","board_id") REFERENCES "public"."boards"("designer_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_pin_likes" ADD CONSTRAINT "board_pin_likes_pin_fk" FOREIGN KEY ("pin_id") REFERENCES "public"."board_pins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_pins" ADD CONSTRAINT "board_pins_board_fk" FOREIGN KEY ("board_id") REFERENCES "public"."boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_pins" ADD CONSTRAINT "board_pins_section_fk" FOREIGN KEY ("board_id","section_id") REFERENCES "public"."board_sections"("board_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_pins" ADD CONSTRAINT "board_pins_product_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_pins" ADD CONSTRAINT "board_pins_variant_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_pins" ADD CONSTRAINT "board_pins_render_fk" FOREIGN KEY ("render_id") REFERENCES "public"."finder_renders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_pins" ADD CONSTRAINT "board_pins_image_fk" FOREIGN KEY ("image_id") REFERENCES "public"."board_images"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_sections" ADD CONSTRAINT "board_sections_board_fk" FOREIGN KEY ("board_id") REFERENCES "public"."boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boards" ADD CONSTRAINT "boards_designer_fk" FOREIGN KEY ("designer_id") REFERENCES "public"."designers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "board_images_board_idx" ON "board_images" USING btree ("board_id");--> statement-breakpoint
CREATE UNIQUE INDEX "board_pins_product_uq" ON "board_pins" USING btree ("board_id","product_id") WHERE "board_pins"."product_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "board_pins_render_uq" ON "board_pins" USING btree ("board_id","render_id") WHERE "board_pins"."render_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "board_pins_image_uq" ON "board_pins" USING btree ("image_id") WHERE "board_pins"."image_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "board_pins_board_section_order_idx" ON "board_pins" USING btree ("board_id","section_id","sort_order");--> statement-breakpoint
CREATE INDEX "board_sections_board_order_idx" ON "board_sections" USING btree ("board_id","sort_order");--> statement-breakpoint
CREATE INDEX "boards_designer_updated_idx" ON "boards" USING btree ("designer_id","updated_at");