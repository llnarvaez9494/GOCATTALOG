-- 0009_designer_links (Prompt 09.5): solicitud, aprobación, rechazo y re-solicitud del
-- vínculo diseñador ↔ tenant. Estado nuevo `definitively_rejected` (solo fraude), política de
-- requisitos por tenant, aprobación instantánea por defecto (dominio corporativo + evidencia
-- completa), historial de intentos y de transiciones (inmutable), invitaciones, documentos de
-- evidencia, notificaciones en la app y bandeja de salida de correo.
-- Nota: el valor nuevo del enum no se usa en esta migración (ADD VALUE no se puede usar en la
-- misma transacción en que se agrega).
CREATE TYPE "public"."link_requirements" AS ENUM('basic', 'basic_optional_evidence', 'evidence_required');--> statement-breakpoint
ALTER TYPE "public"."designer_link_status" ADD VALUE 'definitively_rejected' BEFORE 'revoked';--> statement-breakpoint
CREATE TABLE "designer_evidence_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"designer_id" uuid NOT NULL,
	"storage_url" text NOT NULL,
	"file_name" text,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "designer_evidence_files_designer_id_uq" UNIQUE("designer_id","id"),
	CONSTRAINT "designer_evidence_files_size_ck" CHECK ("designer_evidence_files"."size_bytes" > 0)
);
--> statement-breakpoint
ALTER TABLE "designer_evidence_files" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "designer_invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"email" text,
	"token_hash" text NOT NULL,
	"created_by" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"multi_use" boolean DEFAULT false NOT NULL,
	"uses" integer DEFAULT 0 NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "designer_invitations_token_hash_uq" UNIQUE("token_hash"),
	CONSTRAINT "designer_invitations_uses_ck" CHECK ("designer_invitations"."uses" >= 0),
	CONSTRAINT "designer_invitations_email_lower_ck" CHECK ("designer_invitations"."email" is null or "designer_invitations"."email" = lower("designer_invitations"."email")),
	CONSTRAINT "designer_invitations_multi_use_ck" CHECK (not "designer_invitations"."multi_use" or "designer_invitations"."email" is null)
);
--> statement-breakpoint
ALTER TABLE "designer_invitations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "designer_link_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"link_id" uuid NOT NULL,
	"from_status" text NOT NULL,
	"to_status" text NOT NULL,
	"action" text NOT NULL,
	"actor_id" uuid,
	"actor_kind" text NOT NULL,
	"reason_codes" text[] DEFAULT '{}'::text[] NOT NULL,
	"note" text,
	"request_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "designer_link_events_action_ck" CHECK ("designer_link_events"."action" in ('request', 'accept_invitation', 'auto_approve', 'approve', 'reject', 'reject_definitively', 're_request')),
	CONSTRAINT "designer_link_events_actor_kind_ck" CHECK ("designer_link_events"."actor_kind" in ('designer', 'tenant', 'admin', 'system')),
	CONSTRAINT "designer_link_events_system_actor_ck" CHECK (("designer_link_events"."actor_kind" = 'system') = ("designer_link_events"."actor_id" is null))
);
--> statement-breakpoint
ALTER TABLE "designer_link_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "designer_link_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"link_id" uuid NOT NULL,
	"attempt_no" smallint NOT NULL,
	"source" text NOT NULL,
	"profile_json" jsonb NOT NULL,
	"evidence_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"evaluation_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "designer_link_requests_attempt_ck" CHECK ("designer_link_requests"."attempt_no" BETWEEN 0 AND 2),
	CONSTRAINT "designer_link_requests_source_ck" CHECK ("designer_link_requests"."source" in ('request', 'invitation')),
	CONSTRAINT "designer_link_requests_source_attempt_ck" CHECK (("designer_link_requests"."source" = 'invitation') = ("designer_link_requests"."attempt_no" = 0))
);
--> statement-breakpoint
ALTER TABLE "designer_link_requests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "email_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"to_email" text NOT NULL,
	"template" text NOT NULL,
	"payload_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_outbox_status_ck" CHECK ("email_outbox"."status" in ('pending', 'sent', 'failed')),
	CONSTRAINT "email_outbox_attempts_ck" CHECK ("email_outbox"."attempts" >= 0)
);
--> statement-breakpoint
ALTER TABLE "email_outbox" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"about_tenant_id" uuid,
	"kind" text NOT NULL,
	"payload_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "notifications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "designer_links" DROP CONSTRAINT "designer_links_attempts_ck";--> statement-breakpoint
ALTER TABLE "tenants" ALTER COLUMN "approval_policy" SET DEFAULT 'auto_verified_domain';--> statement-breakpoint
ALTER TABLE "designer_links" ADD COLUMN "rejection_codes" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "designer_links" ADD COLUMN "source" text DEFAULT 'request' NOT NULL;--> statement-breakpoint
ALTER TABLE "designer_links" ADD COLUMN "status_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "designer_links" ADD COLUMN "status_changed_by" uuid;--> statement-breakpoint
ALTER TABLE "designer_links" ADD COLUMN "review_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "designers" ADD COLUMN "full_name" text;--> statement-breakpoint
ALTER TABLE "designers" ADD COLUMN "practice_type" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "link_requirements" "link_requirements" DEFAULT 'basic_optional_evidence' NOT NULL;--> statement-breakpoint
ALTER TABLE "designer_links" ADD CONSTRAINT "designer_links_tenant_id_uq" UNIQUE("tenant_id","id");--> statement-breakpoint
ALTER TABLE "designer_evidence_files" ADD CONSTRAINT "designer_evidence_files_designer_fk" FOREIGN KEY ("designer_id") REFERENCES "public"."designers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "designer_invitations" ADD CONSTRAINT "designer_invitations_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "designer_invitations" ADD CONSTRAINT "designer_invitations_created_by_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "designer_link_events" ADD CONSTRAINT "designer_link_events_link_fk" FOREIGN KEY ("tenant_id","link_id") REFERENCES "public"."designer_links"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "designer_link_events" ADD CONSTRAINT "designer_link_events_actor_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "designer_link_events" ADD CONSTRAINT "designer_link_events_request_fk" FOREIGN KEY ("request_id") REFERENCES "public"."designer_link_requests"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "designer_link_requests" ADD CONSTRAINT "designer_link_requests_link_fk" FOREIGN KEY ("tenant_id","link_id") REFERENCES "public"."designer_links"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_about_tenant_fk" FOREIGN KEY ("about_tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "designer_evidence_files_designer_idx" ON "designer_evidence_files" USING btree ("designer_id","created_at");--> statement-breakpoint
CREATE INDEX "designer_invitations_tenant_created_idx" ON "designer_invitations" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "designer_link_events_tenant_link_idx" ON "designer_link_events" USING btree ("tenant_id","link_id","created_at");--> statement-breakpoint
CREATE INDEX "designer_link_requests_tenant_link_idx" ON "designer_link_requests" USING btree ("tenant_id","link_id","submitted_at");--> statement-breakpoint
CREATE INDEX "email_outbox_status_created_idx" ON "email_outbox" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "notifications_user_created_idx" ON "notifications" USING btree ("user_id","created_at");--> statement-breakpoint
ALTER TABLE "designer_links" ADD CONSTRAINT "designer_links_status_changed_by_fk" FOREIGN KEY ("status_changed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "designer_links" ADD CONSTRAINT "designer_links_source_ck" CHECK ("designer_links"."source" in ('request', 'invitation'));--> statement-breakpoint
UPDATE "designer_links" SET "attempts" = 2 WHERE "attempts" > 2;--> statement-breakpoint
ALTER TABLE "designer_links" ADD CONSTRAINT "designer_links_attempts_ck" CHECK ("designer_links"."attempts" BETWEEN 0 AND 2);--> statement-breakpoint
ALTER TABLE "designers" ADD CONSTRAINT "designers_practice_type_ck" CHECK ("designers"."practice_type" is null or "designers"."practice_type" in ('interior_design', 'architecture', 'workplace_strategy', 'kitchen_bath', 'facility_management', 'other'));;--> statement-breakpoint
-- Vínculos existentes: la última transición conocida es su aprobación o su creación.
UPDATE "designer_links" SET "status_changed_at" = COALESCE("approved_at", "created_at"),
  "status_changed_by" = "approved_by";--> statement-breakpoint
-- Historial de transiciones inmutable (cada transición con timestamp y actor).
CREATE FUNCTION "public"."gc_prevent_link_history_change"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Historial inmutable en %: solo se permite INSERT', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END
$$;
--> statement-breakpoint
CREATE TRIGGER "designer_link_events_immutable" BEFORE UPDATE OR DELETE ON "public"."designer_link_events"
  FOR EACH ROW EXECUTE FUNCTION "public"."gc_prevent_link_history_change"();
--> statement-breakpoint
CREATE TRIGGER "designer_link_events_no_truncate" BEFORE TRUNCATE ON "public"."designer_link_events"
  FOR EACH STATEMENT EXECUTE FUNCTION "public"."gc_prevent_link_history_change"();
--> statement-breakpoint
CREATE TRIGGER "designer_link_requests_immutable" BEFORE UPDATE OR DELETE ON "public"."designer_link_requests"
  FOR EACH ROW EXECUTE FUNCTION "public"."gc_prevent_link_history_change"();
