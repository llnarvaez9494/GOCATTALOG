CREATE TABLE "finder_chat_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"designer_id" uuid NOT NULL,
	"message" text NOT NULL,
	"intent" text,
	"params" jsonb,
	"outcome" text NOT NULL,
	"reason" text,
	"render_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finder_chat_messages_outcome_ck" CHECK ("finder_chat_messages"."outcome" IN ('applied', 'failed', 'rejected', 'navigate', 'not_found')),
	CONSTRAINT "finder_chat_messages_length_ck" CHECK (char_length("finder_chat_messages"."message") <= 280),
	CONSTRAINT "finder_chat_messages_intent_ck" CHECK ("finder_chat_messages"."intent" IS NULL OR "finder_chat_messages"."intent" IN ('change_color', 'resize', 'remove_object', 'other_option', 'move')),
	CONSTRAINT "finder_chat_messages_applied_ck" CHECK ("finder_chat_messages"."outcome" <> 'applied' OR "finder_chat_messages"."render_id" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "finder_chat_messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "finder_renders" ADD COLUMN "kind" text DEFAULT 'replace' NOT NULL;--> statement-breakpoint
ALTER TABLE "finder_renders" ADD COLUMN "box" jsonb;--> statement-breakpoint
ALTER TABLE "finder_chat_messages" ADD CONSTRAINT "finder_chat_messages_session_fk" FOREIGN KEY ("session_id") REFERENCES "public"."finder_replace_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finder_chat_messages" ADD CONSTRAINT "finder_chat_messages_designer_fk" FOREIGN KEY ("designer_id") REFERENCES "public"."designers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finder_chat_messages" ADD CONSTRAINT "finder_chat_messages_render_fk" FOREIGN KEY ("render_id") REFERENCES "public"."finder_renders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "finder_chat_messages_session_idx" ON "finder_chat_messages" USING btree ("session_id","created_at");--> statement-breakpoint
ALTER TABLE "finder_renders" ADD CONSTRAINT "finder_renders_kind_ck" CHECK ("finder_renders"."kind" IN ('replace', 'chat'));