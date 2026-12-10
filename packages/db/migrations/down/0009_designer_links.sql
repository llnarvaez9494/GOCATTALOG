-- DOWN de 0009_designer_links. Pérdida de datos documentada: se pierden los intentos, el
-- historial de transiciones, las invitaciones, los documentos de evidencia (solo las filas;
-- los archivos quedan en el bucket), las notificaciones y la cola de correo. Los vínculos
-- con rechazo definitivo vuelven a `rejected`. La política de requisitos se pierde.
DROP TABLE "designer_link_events";--> statement-breakpoint
DROP TABLE "designer_link_requests";--> statement-breakpoint
DROP FUNCTION "public"."gc_prevent_link_history_change"();--> statement-breakpoint
DROP TABLE "designer_invitations";--> statement-breakpoint
DROP TABLE "designer_evidence_files";--> statement-breakpoint
DROP TABLE "notifications";--> statement-breakpoint
DROP TABLE "email_outbox";--> statement-breakpoint
ALTER TABLE "designer_links" DROP CONSTRAINT "designer_links_status_changed_by_fk";--> statement-breakpoint
ALTER TABLE "designer_links" DROP CONSTRAINT "designer_links_tenant_id_uq";--> statement-breakpoint
ALTER TABLE "designer_links" DROP CONSTRAINT "designer_links_source_ck";--> statement-breakpoint
ALTER TABLE "designer_links" DROP CONSTRAINT "designer_links_attempts_ck";--> statement-breakpoint
ALTER TABLE "designer_links" ADD CONSTRAINT "designer_links_attempts_ck" CHECK ("designer_links"."attempts" >= 0);--> statement-breakpoint
ALTER TABLE "designer_links" DROP COLUMN "rejection_codes";--> statement-breakpoint
ALTER TABLE "designer_links" DROP COLUMN "source";--> statement-breakpoint
ALTER TABLE "designer_links" DROP COLUMN "status_changed_at";--> statement-breakpoint
ALTER TABLE "designer_links" DROP COLUMN "status_changed_by";--> statement-breakpoint
ALTER TABLE "designer_links" DROP COLUMN "review_due_at";--> statement-breakpoint
ALTER TABLE "designers" DROP CONSTRAINT "designers_practice_type_ck";--> statement-breakpoint
ALTER TABLE "designers" DROP COLUMN "full_name";--> statement-breakpoint
ALTER TABLE "designers" DROP COLUMN "practice_type";--> statement-breakpoint
ALTER TABLE "tenants" DROP COLUMN "link_requirements";--> statement-breakpoint
DROP TYPE "public"."link_requirements";--> statement-breakpoint
ALTER TABLE "tenants" ALTER COLUMN "approval_policy" SET DEFAULT 'manual';--> statement-breakpoint
-- Postgres no permite quitar un valor de un enum: se recrea el tipo.
ALTER TABLE "designer_links" ALTER COLUMN "status" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "designer_links" ALTER COLUMN "status" TYPE text;--> statement-breakpoint
UPDATE "designer_links" SET "status" = 'rejected' WHERE "status" = 'definitively_rejected';--> statement-breakpoint
DROP TYPE "public"."designer_link_status";--> statement-breakpoint
CREATE TYPE "public"."designer_link_status" AS ENUM('pending', 'approved', 'rejected', 'revoked');--> statement-breakpoint
ALTER TABLE "designer_links" ALTER COLUMN "status" TYPE "public"."designer_link_status" USING "status"::"public"."designer_link_status";--> statement-breakpoint
ALTER TABLE "designer_links" ALTER COLUMN "status" SET DEFAULT 'pending';
