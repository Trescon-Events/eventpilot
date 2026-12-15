-- ─────────────────────────────────────────────────────────────────────────────
-- FINANCE PORTAL — Release 1b budgets  (docs/build_suggestions/finance-portal.md, section 3.6)
--
-- Safe to run twice. Same rules as finance_portal_01_core.sql: row-level security ON with no policies,
-- nothing can be deleted (a budget line is set to 0, never removed), every change is written to fp_audit_log by the app.
--
-- One "budget set" = one set of lines:
--   · scope 'event'     one per event. Total comes from the Staff Portal (events.sp_budget). Budget owners enter the
--                       breakdown per expense type and expected month; finance reviews it. No Board step (the total was
--                       already approved in the Staff Portal).
--   · scope 'office'    one per office per calendar year, entered by a finance admin, approved once a year by the Board.
--   · scope 'corporate' one per calendar year, same flow.
-- Revisions of an approved set keep the original: each line keeps original_amount (the first approved figure), amount
-- (the current approved figure) and proposed_amount (a revision waiting for the Board).
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS fp_budget_sets (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope            TEXT NOT NULL CHECK (scope IN ('event','office','corporate')),
  event_id         UUID REFERENCES events(id),
  office_code      TEXT REFERENCES fp_offices(code),
  year             INT,
  currency         TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','reviewed','awaiting_board','approved','rejected')),
  revision_pending BOOLEAN NOT NULL DEFAULT false,      -- an approved set with changes waiting for the Board
  revision_reason  TEXT,
  submitted_by     UUID REFERENCES staff_members(id),
  submitted_at     TIMESTAMPTZ,
  reviewed_by      UUID REFERENCES staff_members(id),   -- finance review of an event breakdown
  reviewed_at      TIMESTAMPTZ,
  approved_by      UUID REFERENCES staff_members(id),   -- Board (office / corporate)
  approved_at      TIMESTAMPTZ,
  created_by       UUID REFERENCES staff_members(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (scope <> 'event'     OR event_id IS NOT NULL),
  CHECK (scope <> 'office'    OR (office_code IS NOT NULL AND year IS NOT NULL)),
  CHECK (scope <> 'corporate' OR year IS NOT NULL),
  CHECK (scope = 'event' OR status IN ('draft','awaiting_board','approved','rejected')),
  CHECK (scope <> 'event' OR status IN ('draft','submitted','reviewed'))
);
CREATE UNIQUE INDEX IF NOT EXISTS fp_budget_sets_event_uq     ON fp_budget_sets (event_id) WHERE scope = 'event';
CREATE UNIQUE INDEX IF NOT EXISTS fp_budget_sets_office_uq    ON fp_budget_sets (office_code, year) WHERE scope = 'office';
CREATE UNIQUE INDEX IF NOT EXISTS fp_budget_sets_corporate_uq ON fp_budget_sets (year) WHERE scope = 'corporate';

CREATE TABLE IF NOT EXISTS fp_budget_lines (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  set_id           UUID NOT NULL REFERENCES fp_budget_sets(id),
  expense_type_id  UUID NOT NULL REFERENCES fp_expense_types(id),
  period           DATE NOT NULL CHECK (EXTRACT(DAY FROM period) = 1),   -- the month it is expected to be spent
  amount           NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),   -- the current figure (approved, for office/corporate)
  original_amount  NUMERIC(14,2) CHECK (original_amount >= 0),            -- the first approved figure, kept forever
  proposed_amount  NUMERIC(14,2) CHECK (proposed_amount >= 0),            -- a revision waiting for the Board
  note             TEXT,
  updated_by       UUID REFERENCES staff_members(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (set_id, expense_type_id, period)
);
CREATE INDEX IF NOT EXISTS fp_budget_lines_set ON fp_budget_lines (set_id);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['fp_budget_sets','fp_budget_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_no_delete', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION fp_block_delete()', t || '_no_delete', t);
  END LOOP;
END $$;
