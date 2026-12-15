-- ─────────────────────────────────────────────────────────────────────────────
-- FINANCE PORTAL — Release 1a core tables  (docs/build_suggestions/finance-portal.md, section 4)
--
-- Applied BY HAND by Madhu (the repo has no migration runner). Safe to run twice (IF NOT EXISTS / ON CONFLICT).
--
-- Rules baked in here:
--   · Every table is prefixed fp_.
--   · Row-level security is ON with NO policies: nothing is readable with the public key. The app reads and
--     writes only through its own server routes (service role), which check permissions themselves.
--   · NOTHING can be deleted. A trigger refuses DELETE on every table that holds a record of what happened.
--     Requests are cancelled with a reason, never removed.
--   · The audit log can never be edited or deleted either.
--   · No salary or payroll data lives here, ever.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── 0. Shared helpers ────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION fp_block_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Finance Portal records cannot be deleted (table %). Cancel or deactivate instead.', TG_TABLE_NAME;
END; $$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION fp_block_update() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Finance Portal audit records cannot be edited (table %).', TG_TABLE_NAME;
END; $$ LANGUAGE plpgsql;

-- ── 1. Setup data ────────────────────────────────────────────────────────────
-- Offices use the same keys as staff_members.office_id so staff can be matched to an office directly.
CREATE TABLE IF NOT EXISTS fp_offices (
  code        TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  active      BOOLEAN NOT NULL DEFAULT true,
  sort_order  INT NOT NULL DEFAULT 0
);
INSERT INTO fp_offices (code, name, sort_order) VALUES
  ('manipal',   'Manipal',   1),
  ('bangalore', 'Bengaluru', 2),
  ('mangalore', 'Mangaluru', 3),
  ('dubai',     'Dubai',     4)
ON CONFLICT (code) DO NOTHING;

-- Groups are FIXED (the app never edits them); types under them are editable by finance admins.
CREATE TABLE IF NOT EXISTS fp_expense_groups (
  code        TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('event','overhead')),
  sort_order  INT NOT NULL DEFAULT 0
);
INSERT INTO fp_expense_groups (code, name, kind, sort_order) VALUES
  ('venue_production',   'Venue and production',           'event',    1),
  ('hospitality',        'Hospitality',                    'event',    2),
  ('speakers_guests',    'Speakers and guests',            'event',    3),
  ('marketing',          'Marketing',                      'event',    4),
  ('print_signage',      'Print and signage',              'event',    5),
  ('event_staffing',     'Event staffing',                 'event',    6),
  ('event_tech',         'Event tech',                     'event',    7),
  ('government_permits', 'Government and permits',         'event',    8),
  ('sales_costs',        'Sales costs',                    'event',    9),
  ('staff_travel',       'Staff travel for events',        'event',   10),
  ('premises',           'Premises',                       'overhead',11),
  ('software_subs',      'Software and subscriptions',     'overhead',12),
  ('professional',       'Professional services',          'overhead',13),
  ('office_admin',       'Office and admin',               'overhead',14),
  ('people_costs',       'People costs (non-salary)',      'overhead',15),
  ('bank_charges',       'Bank and finance charges',       'overhead',16),
  ('business_dev',       'Business development',           'overhead',17)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS fp_expense_types (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_code  TEXT NOT NULL REFERENCES fp_expense_groups(code),
  name        TEXT NOT NULL,
  active      BOOLEAN NOT NULL DEFAULT true,
  sort_order  INT NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (group_code, name)
);
INSERT INTO fp_expense_types (group_code, name, sort_order) VALUES
  ('venue_production','Venue hire',1),('venue_production','Stage, AV and lighting',2),('venue_production','Exhibition build and booths',3),
  ('venue_production','Furniture and décor',4),('venue_production','Venue services (power, internet, security, cleaning)',5),
  ('hospitality','Catering',1),('hospitality','VIP and speaker hospitality',2),('hospitality','Gifts',3),('hospitality','Awards and trophies',4),
  ('speakers_guests','Flights',1),('speakers_guests','Hotels',2),('speakers_guests','Ground transport',3),('speakers_guests','Visas',4),('speakers_guests','Speaker fees',5),
  ('marketing','Paid ads',1),('marketing','Creative and design agencies',2),('marketing','PR and media',3),
  ('marketing','Video and photography',4),('marketing','Data and email lists',5),('marketing','Merchandise',6),
  ('print_signage','Banners and signage',1),('print_signage','Badges',2),('print_signage','Printed collateral',3),
  ('event_staffing','Freelancers',1),('event_staffing','Hosts and emcees',2),('event_staffing','Temporary staff',3),
  ('event_tech','Ticketing and registration',1),('event_tech','Event app',2),('event_tech','Badge systems',3),
  ('government_permits','Licences',1),('government_permits','Permits',2),('government_permits','Local event fees',3),
  ('sales_costs','Agent and partner commissions',1),
  ('staff_travel','Flights',1),('staff_travel','Hotels',2),('staff_travel','Per diems',3),
  ('premises','Rent',1),('premises','Utilities',2),('premises','Maintenance',3),('premises','Housekeeping',4),
  ('software_subs','Software and subscriptions (general)',1),
  ('professional','Accounting',1),('professional','Legal',2),('professional','Audit',3),('professional','Consultants',4),('professional','Recruitment',5),
  ('office_admin','Supplies',1),('office_admin','Courier',2),('office_admin','Phone and internet',3),
  ('people_costs','Training',1),('people_costs','Staff welfare',2),('people_costs','Team events',3),('people_costs','Gym reimbursements',4),('people_costs','Insurance',5),
  ('bank_charges','Bank fees',1),('bank_charges','Currency conversion losses',2),
  ('business_dev','Non-event travel',1),('business_dev','Client entertainment',2)
ON CONFLICT (group_code, name) DO NOTHING;

-- Who holds which Finance Portal role. "Requester" needs no row (every signed-in staff member is one).
-- "Platform owner" is Madhu, fixed in code (app/lib/access/super-admin.ts), so it has no row either.
-- office_code only matters for finance_reviewer (a reviewer checks requests for their office).
CREATE TABLE IF NOT EXISTS fp_role_assignments (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id     UUID NOT NULL REFERENCES staff_members(id),
  role         TEXT NOT NULL CHECK (role IN ('finance_admin','finance_reviewer','payer','finance_viewer','board_approver','budget_owner')),
  office_code  TEXT REFERENCES fp_offices(code),
  active       BOOLEAN NOT NULL DEFAULT true,
  granted_by   UUID REFERENCES staff_members(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at     TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS fp_role_unique_active
  ON fp_role_assignments (staff_id, role, COALESCE(office_code, '')) WHERE active;
CREATE INDEX IF NOT EXISTS fp_role_staff_idx ON fp_role_assignments (staff_id) WHERE active;

-- Who is the internal approver. Most specific rule wins: a type beats a group, one event / one office beats "all".
-- A rule names EITHER a group OR one type (never both blank).
CREATE TABLE IF NOT EXISTS fp_approval_rules (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_code        TEXT REFERENCES fp_expense_groups(code),
  type_id           UUID REFERENCES fp_expense_types(id),
  scope_kind        TEXT NOT NULL CHECK (scope_kind IN ('all_events','event','office','corporate','all')),
  event_id          UUID REFERENCES events(id),
  office_code       TEXT REFERENCES fp_offices(code),
  approver_staff_id UUID NOT NULL REFERENCES staff_members(id),
  active            BOOLEAN NOT NULL DEFAULT true,
  created_by        UUID REFERENCES staff_members(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (group_code IS NOT NULL OR type_id IS NOT NULL),
  CHECK (scope_kind <> 'event'  OR event_id IS NOT NULL),
  CHECK (scope_kind <> 'office' OR office_code IS NOT NULL)
);

-- One fixed rate per currency per month, to USD. Set by a finance admin.
CREATE TABLE IF NOT EXISTS fp_exchange_rates (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  currency    TEXT NOT NULL,
  month       DATE NOT NULL CHECK (EXTRACT(day FROM month) = 1),
  rate_to_usd NUMERIC(18,8) NOT NULL CHECK (rate_to_usd > 0),
  set_by      UUID REFERENCES staff_members(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (currency, month)
);

-- ── 2. Subscriptions ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS fp_subscriptions (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tool_name          TEXT NOT NULL,
  owner_staff_id     UUID REFERENCES staff_members(id),
  purpose            TEXT,
  billing_cycle      TEXT NOT NULL CHECK (billing_cycle IN ('monthly','yearly','usage')),
  next_renewal_date  DATE,
  amount             NUMERIC(14,2) NOT NULL CHECK (amount >= 0),
  currency           TEXT NOT NULL DEFAULT 'USD',
  card_last4         TEXT CHECK (card_last4 IS NULL OR card_last4 ~ '^[0-9]{4}$'),   -- last 4 only, never a full number
  cost_kind          TEXT NOT NULL DEFAULT 'corporate' CHECK (cost_kind IN ('event','office','corporate')),
  event_id           UUID REFERENCES events(id),
  office_code        TEXT REFERENCES fp_offices(code),
  expense_type_id    UUID REFERENCES fp_expense_types(id),
  status             TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled')),
  cancelled_reason   TEXT,
  created_by         UUID REFERENCES staff_members(id),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── 3. Requests, commitments, approvals ──────────────────────────────────────
-- A commitment groups an advance, part payments and the balance for one vendor engagement.
CREATE TABLE IF NOT EXISTS fp_commitments (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id     UUID REFERENCES ops_vendors(id),
  description   TEXT NOT NULL,
  agreed_total  NUMERIC(14,2) NOT NULL CHECK (agreed_total > 0),
  currency      TEXT NOT NULL,
  created_by    UUID REFERENCES staff_members(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE SEQUENCE IF NOT EXISTS fp_request_number_seq START 1;

CREATE TABLE IF NOT EXISTS fp_requests (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number             BIGINT NOT NULL DEFAULT nextval('fp_request_number_seq') UNIQUE,   -- shown as FP-000123
  kind               TEXT NOT NULL CHECK (kind IN ('vendor_payment','reimbursement','subscription_renewal','top_up')),
  requested_by       UUID NOT NULL REFERENCES staff_members(id),
  cost_kind          TEXT NOT NULL CHECK (cost_kind IN ('event','office','corporate')),
  event_id           UUID REFERENCES events(id),
  office_code        TEXT REFERENCES fp_offices(code),
  expense_type_id    UUID NOT NULL REFERENCES fp_expense_types(id),
  vendor_id          UUID REFERENCES ops_vendors(id),            -- vendor payments: the Operations Hub vendor record
  payee_staff_id     UUID REFERENCES staff_members(id),          -- reimbursements: the staff member being paid back
  subscription_id    UUID REFERENCES fp_subscriptions(id),
  commitment_id      UUID REFERENCES fp_commitments(id),
  description        TEXT NOT NULL,
  amount             NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  currency           TEXT NOT NULL,
  due_date           DATE NOT NULL,
  stage              TEXT NOT NULL DEFAULT 'planned' CHECK (stage IN ('planned','invoice_received')),
  payment_kind       TEXT NOT NULL DEFAULT 'full' CHECK (payment_kind IN ('full','advance','part','balance')),
  urgent             BOOLEAN NOT NULL DEFAULT false,
  urgent_reason      TEXT,
  status             TEXT NOT NULL DEFAULT 'planned' CHECK (status IN (
                       'planned','awaiting_internal','awaiting_finance','awaiting_board','approved',
                       'in_run','paid','sent_back','on_hold','rejected','cancelled')),
  internal_approver_id UUID REFERENCES staff_members(id),        -- chosen from the rules when the request is submitted
  waiting_on_id      UUID REFERENCES staff_members(id),          -- the person whose turn it is (null at Board / finance pool)
  waiting_since      TIMESTAMPTZ,
  board_approved_by  UUID REFERENCES staff_members(id),
  board_approved_at  TIMESTAMPTZ,
  cancelled_reason   TEXT,
  locked             BOOLEAN NOT NULL DEFAULT false,              -- true once paid
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (cost_kind <> 'event'  OR event_id IS NOT NULL),
  CHECK (cost_kind <> 'office' OR office_code IS NOT NULL),
  CHECK (kind <> 'reimbursement' OR payee_staff_id IS NOT NULL),
  CHECK (kind <> 'vendor_payment' OR vendor_id IS NOT NULL),
  CHECK (NOT urgent OR urgent_reason IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS fp_requests_status_idx   ON fp_requests (status);
CREATE INDEX IF NOT EXISTS fp_requests_by_idx       ON fp_requests (requested_by);
CREATE INDEX IF NOT EXISTS fp_requests_due_idx      ON fp_requests (due_date);
CREATE INDEX IF NOT EXISTS fp_requests_waiting_idx  ON fp_requests (waiting_on_id) WHERE waiting_on_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS fp_requests_event_idx    ON fp_requests (event_id);
CREATE INDEX IF NOT EXISTS fp_requests_sub_idx      ON fp_requests (subscription_id);

-- One row per step per request, and one row for every decision.
CREATE TABLE IF NOT EXISTS fp_approval_steps (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id     UUID NOT NULL REFERENCES fp_requests(id),
  step           TEXT NOT NULL CHECK (step IN ('internal','finance','board')),
  expected_id    UUID REFERENCES staff_members(id),
  actor_id       UUID REFERENCES staff_members(id),              -- null when the system acted (skip, auto-move)
  action         TEXT NOT NULL CHECK (action IN ('approve','send_back','reject','hold','ask_info','skipped','auto_moved','answered')),
  comment        TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fp_steps_request_idx ON fp_approval_steps (request_id, created_at);

CREATE TABLE IF NOT EXISTS fp_comments (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id  UUID NOT NULL REFERENCES fp_requests(id),
  author_id   UUID NOT NULL REFERENCES staff_members(id),
  body        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fp_comments_request_idx ON fp_comments (request_id, created_at);

-- ── 4. Documents (files live in private storage; this table only points at them) ─
CREATE TABLE IF NOT EXISTS fp_documents (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id   UUID NOT NULL REFERENCES fp_requests(id),
  kind         TEXT NOT NULL CHECK (kind IN ('invoice','quote','po','receipt','proof_of_payment','other')),
  file_name    TEXT NOT NULL,
  storage_path TEXT NOT NULL UNIQUE,
  mime_type    TEXT,
  size_bytes   BIGINT,
  uploaded_by  UUID NOT NULL REFERENCES staff_members(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fp_documents_request_idx ON fp_documents (request_id);

-- ── 5. Payment runs and payments ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS fp_payment_runs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_date    DATE NOT NULL UNIQUE,                            -- the Wednesday
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  closed_by   UUID REFERENCES staff_members(id),
  closed_at   TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (EXTRACT(dow FROM run_date) = 3)
);

CREATE TABLE IF NOT EXISTS fp_payments (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id      UUID NOT NULL REFERENCES fp_requests(id) UNIQUE,   -- one payment per request (part payments are separate requests)
  run_id          UUID REFERENCES fp_payment_runs(id),
  outside_run     BOOLEAN NOT NULL DEFAULT false,
  amount_paid     NUMERIC(14,2) NOT NULL CHECK (amount_paid > 0),
  currency        TEXT NOT NULL,
  paid_date       DATE NOT NULL,
  bank_reference  TEXT,
  rate_to_usd     NUMERIC(18,8) NOT NULL CHECK (rate_to_usd > 0),    -- stored at payment time so past figures never change
  proof_document_id UUID NOT NULL REFERENCES fp_documents(id),       -- proof is required
  paid_by         UUID NOT NULL REFERENCES staff_members(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (outside_run OR run_id IS NOT NULL)
);

-- Which run an approved request is in (a request may be carried forward, so this is separate from the payment).
CREATE TABLE IF NOT EXISTS fp_run_items (
  run_id      UUID NOT NULL REFERENCES fp_payment_runs(id),
  request_id  UUID NOT NULL REFERENCES fp_requests(id),
  added_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, request_id)
);

-- ── 6. Audit log and email de-duplication ────────────────────────────────────
CREATE TABLE IF NOT EXISTS fp_audit_log (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id    UUID REFERENCES staff_members(id),               -- null = the system (cron)
  action      TEXT NOT NULL,                                   -- e.g. request.create, request.approve, rule.update, document.download
  record_type TEXT NOT NULL,
  record_id   TEXT,
  request_id  UUID REFERENCES fp_requests(id),
  old_values  JSONB,
  new_values  JSONB,
  note        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fp_audit_request_idx ON fp_audit_log (request_id, created_at);
CREATE INDEX IF NOT EXISTS fp_audit_actor_idx   ON fp_audit_log (actor_id, created_at);
CREATE INDEX IF NOT EXISTS fp_audit_time_idx    ON fp_audit_log (created_at DESC);

-- A scheduled email is only sent if its key is new, so a re-run of a cron never double-sends.
CREATE TABLE IF NOT EXISTS fp_email_log (
  key         TEXT PRIMARY KEY,                                -- e.g. board-batch:2026-12-17, approver-daily:<staff>:2026-12-14
  sent_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  recipients  TEXT[] NOT NULL DEFAULT '{}'
);

-- ── 7. Lock it down ──────────────────────────────────────────────────────────
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'fp_offices','fp_expense_groups','fp_expense_types','fp_role_assignments','fp_approval_rules','fp_exchange_rates',
    'fp_subscriptions','fp_commitments','fp_requests','fp_approval_steps','fp_comments','fp_documents',
    'fp_payment_runs','fp_payments','fp_run_items','fp_audit_log','fp_email_log'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);                                   -- no policies = no public access
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_no_delete', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION fp_block_delete()', t || '_no_delete', t);
  END LOOP;
END $$;

-- Append-only tables also refuse edits.
DROP TRIGGER IF EXISTS fp_audit_log_no_update ON fp_audit_log;
CREATE TRIGGER fp_audit_log_no_update BEFORE UPDATE ON fp_audit_log FOR EACH ROW EXECUTE FUNCTION fp_block_update();
DROP TRIGGER IF EXISTS fp_approval_steps_no_update ON fp_approval_steps;
CREATE TRIGGER fp_approval_steps_no_update BEFORE UPDATE ON fp_approval_steps FOR EACH ROW EXECUTE FUNCTION fp_block_update();
DROP TRIGGER IF EXISTS fp_documents_no_update ON fp_documents;
CREATE TRIGGER fp_documents_no_update BEFORE UPDATE ON fp_documents FOR EACH ROW EXECUTE FUNCTION fp_block_update();
DROP TRIGGER IF EXISTS fp_payments_no_update ON fp_payments;
CREATE TRIGGER fp_payments_no_update BEFORE UPDATE ON fp_payments FOR EACH ROW EXECUTE FUNCTION fp_block_update();

-- Once paid, a request is locked: no further edits to it.
CREATE OR REPLACE FUNCTION fp_requests_lock_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.locked THEN
    RAISE EXCEPTION 'Request FP-% is paid and locked; it cannot be changed.', OLD.number;
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS fp_requests_lock ON fp_requests;
CREATE TRIGGER fp_requests_lock BEFORE UPDATE ON fp_requests FOR EACH ROW EXECUTE FUNCTION fp_requests_lock_guard();
