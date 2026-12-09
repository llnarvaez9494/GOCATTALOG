-- 0002_guards_reference — protección del historial de cotizaciones + vocabularios base.

-- 1) Historial inmutable: nunca borrado físico de cotizaciones ni de sus ítems.
--    (DROP TABLE en las migraciones "down" no dispara estos triggers.)
CREATE FUNCTION "public"."gc_prevent_quote_history_delete"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Borrado físico no permitido en %: el historial de cotizaciones es inmutable', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END
$$;
--> statement-breakpoint
CREATE TRIGGER "quotes_no_delete" BEFORE DELETE ON "public"."quotes"
  FOR EACH ROW EXECUTE FUNCTION "public"."gc_prevent_quote_history_delete"();
--> statement-breakpoint
CREATE TRIGGER "quotes_no_truncate" BEFORE TRUNCATE ON "public"."quotes"
  FOR EACH STATEMENT EXECUTE FUNCTION "public"."gc_prevent_quote_history_delete"();
--> statement-breakpoint
CREATE TRIGGER "quote_items_no_delete" BEFORE DELETE ON "public"."quote_items"
  FOR EACH ROW EXECUTE FUNCTION "public"."gc_prevent_quote_history_delete"();
--> statement-breakpoint
CREATE TRIGGER "quote_items_no_truncate" BEFORE TRUNCATE ON "public"."quote_items"
  FOR EACH STATEMENT EXECUTE FUNCTION "public"."gc_prevent_quote_history_delete"();
--> statement-breakpoint

-- 2) Categorías de oficina (extensibles: agregar una = INSERT, sin migración destructiva).
INSERT INTO "public"."office_categories" ("code", "label", "sort_order") VALUES
  ('task_seating',        'Task seating',        10),
  ('executive_seating',   'Executive seating',   20),
  ('guest_seating',       'Guest seating',       30),
  ('workstation',         'Workstations',        40),
  ('benching',            'Benching',            50),
  ('meeting_table',       'Meeting tables',      60),
  ('private_office_desk', 'Private office desks', 70),
  ('storage',             'Storage',             80),
  ('lounge',              'Lounge',              90),
  ('acoustic',            'Acoustic',           100),
  ('accessory',           'Accessories',        110)
ON CONFLICT ("code") DO NOTHING;
--> statement-breakpoint

-- 3) Estándares de certificación (también extensibles por INSERT).
INSERT INTO "public"."certification_standards" ("code", "label") VALUES
  ('ANSI_BIFMA_X5_1', 'ANSI/BIFMA X5.1 — General-purpose office chairs'),
  ('ANSI_BIFMA_X5_5', 'ANSI/BIFMA X5.5 — Desk/table products'),
  ('ANSI_BIFMA_X5_9', 'ANSI/BIFMA X5.9 — Storage units'),
  ('ANSI_BIFMA_X7_1', 'ANSI/BIFMA X7.1 — Low-emitting furniture'),
  ('LEVEL_1',         'BIFMA LEVEL 1'),
  ('LEVEL_2',         'BIFMA LEVEL 2'),
  ('LEVEL_3',         'BIFMA LEVEL 3'),
  ('GREENGUARD',      'UL GREENGUARD'),
  ('GREENGUARD_GOLD', 'UL GREENGUARD Gold'),
  ('CAL_117',         'California Technical Bulletin 117'),
  ('TB_117_2013',     'California TB 117-2013'),
  ('BAA',             'Build America, Buy America Act'),
  ('TAA',             'Trade Agreements Act')
ON CONFLICT ("code") DO NOTHING;
