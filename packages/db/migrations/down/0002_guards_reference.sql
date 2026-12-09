-- DOWN 0002_guards_reference — revierte triggers y vocabularios base.
DELETE FROM "public"."certification_standards" WHERE "code" IN (
  'ANSI_BIFMA_X5_1', 'ANSI_BIFMA_X5_5', 'ANSI_BIFMA_X5_9', 'ANSI_BIFMA_X7_1',
  'LEVEL_1', 'LEVEL_2', 'LEVEL_3', 'GREENGUARD', 'GREENGUARD_GOLD',
  'CAL_117', 'TB_117_2013', 'BAA', 'TAA'
);
--> statement-breakpoint
DELETE FROM "public"."office_categories" WHERE "code" IN (
  'task_seating', 'executive_seating', 'guest_seating', 'workstation', 'benching',
  'meeting_table', 'private_office_desk', 'storage', 'lounge', 'acoustic', 'accessory'
);
--> statement-breakpoint
DROP TRIGGER IF EXISTS "quote_items_no_truncate" ON "public"."quote_items";
--> statement-breakpoint
DROP TRIGGER IF EXISTS "quote_items_no_delete" ON "public"."quote_items";
--> statement-breakpoint
DROP TRIGGER IF EXISTS "quotes_no_truncate" ON "public"."quotes";
--> statement-breakpoint
DROP TRIGGER IF EXISTS "quotes_no_delete" ON "public"."quotes";
--> statement-breakpoint
DROP FUNCTION IF EXISTS "public"."gc_prevent_quote_history_delete"();
