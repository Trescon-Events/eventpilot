-- Finance Portal TEST seed: fake people and fake data ONLY. Run it in the TEST Supabase project, never in live.
-- Every email ends in @example.invalid so nothing can ever be delivered. Safe to re-run (it skips what exists).
-- Load supabase/finance_portal_test_schema.sql first. No passwords are created: EventPilot signs in with Microsoft SSO only, see FINANCE_PORTAL_HANDOFF.md.
-- Nothing here touches salary or payroll.

INSERT INTO staff_members (name, email, department, role, account_type, is_active) VALUES
  ('Test Requester',        'requester@example.invalid',   'Marketing',  'Executive',          'internal', true),
  ('Test Venue Head',       'venue-head@example.invalid',  'Operations', 'Operations Director','internal', true),
  ('Test Marketing Head',   'marketing-head@example.invalid','Marketing','Marketing Director',  'internal', true),
  ('Test Office Admin',     'office-admin@example.invalid','Admin',      'Administrative Manager','internal', true),
  ('Test Finance Admin',    'finance-admin@example.invalid','Finance',   'Finance Executive',  'internal', true),
  ('Test Finance Reviewer', 'finance-reviewer@example.invalid','Finance','Finance Executive',  'internal', true),
  ('Test Payer',            'payer@example.invalid',       'Finance',    'Finance Executive',  'internal', true),
  ('Test Viewer',           'viewer@example.invalid',      'Finance',    'Credit Controller',  'internal', true),
  ('Test Board One',        'board1@example.invalid',      'Board',      'Chairman',           'internal', true),
  ('Test Board Two',        'board2@example.invalid',      'Board',      'Managing Director',  'internal', true),
  ('Test Board Three',      'board3@example.invalid',      'Board',      'CEO',                'internal', true)
ON CONFLICT (email) DO NOTHING;

INSERT INTO fp_role_assignments (staff_id, role, office_code)
SELECT s.id, v.role, v.office FROM (VALUES
  ('finance-admin@example.invalid','finance_admin',NULL), ('finance-reviewer@example.invalid','finance_reviewer','dubai'),
  ('payer@example.invalid','payer',NULL), ('viewer@example.invalid','finance_viewer',NULL),
  ('board1@example.invalid','board_approver',NULL), ('board2@example.invalid','board_approver',NULL), ('board3@example.invalid','board_approver',NULL)
) v(email, role, office) JOIN staff_members s ON s.email = v.email
WHERE NOT EXISTS (SELECT 1 FROM fp_role_assignments a WHERE a.staff_id = s.id AND a.role = v.role AND a.active);

INSERT INTO events (name, status, type, event_date, end_date, sp_budget, sp_currency)
SELECT v.* FROM (VALUES
  ('TEST Summit Dubai 2027', 'planning', 'conference', DATE '2027-03-10', DATE '2027-03-12', 400000::numeric, 'USD'),
  ('TEST Forum Mumbai 2027', 'planning', 'conference', DATE '2027-05-05', DATE '2027-05-06', 3000000::numeric, 'INR')
) v(name, status, type, event_date, end_date, sp_budget, sp_currency)
WHERE NOT EXISTS (SELECT 1 FROM events e WHERE e.name = v.name);

INSERT INTO ops_vendors (name)
SELECT v FROM (VALUES ('TEST Venue Co'), ('TEST Print House'), ('TEST Ad Agency')) t(v)
WHERE NOT EXISTS (SELECT 1 FROM ops_vendors o WHERE o.name = t.v);

-- Approval rules: venue group -> venue head, paid ads -> marketing head, rent in Dubai -> office admin, everything else in marketing -> marketing head.
INSERT INTO fp_approval_rules (group_code, type_id, scope_kind, approver_staff_id)
SELECT v.g, (SELECT id FROM fp_expense_types WHERE name = v.t LIMIT 1), v.scope, (SELECT id FROM staff_members WHERE email = v.email)
FROM (VALUES
  ('venue_production', NULL, 'all_events', 'venue-head@example.invalid'),
  (NULL, 'Paid ads', 'all', 'marketing-head@example.invalid'),
  ('marketing', NULL, 'all', 'marketing-head@example.invalid'),
  (NULL, 'Rent', 'all', 'office-admin@example.invalid')
) v(g, t, scope, email)
WHERE NOT EXISTS (SELECT 1 FROM fp_approval_rules r WHERE r.active AND r.scope_kind = v.scope AND r.group_code IS NOT DISTINCT FROM v.g
  AND r.type_id IS NOT DISTINCT FROM (SELECT id FROM fp_expense_types WHERE name = v.t LIMIT 1));

-- Fixed exchange rates: this month and the next two (made up).
INSERT INTO fp_exchange_rates (currency, month, rate_to_usd)
SELECT c.cur, date_trunc('month', now())::date + (m || ' month')::interval, c.rate
FROM (VALUES ('AED', 0.2723), ('INR', 0.0119), ('SAR', 0.2667), ('AUD', 0.65)) c(cur, rate), generate_series(0, 2) m
WHERE NOT EXISTS (SELECT 1 FROM fp_exchange_rates x WHERE x.currency = c.cur AND x.month = (date_trunc('month', now())::date + (m || ' month')::interval)::date);

-- A few requests in different states (no files; attach test files through the screens).
INSERT INTO fp_requests (kind, requested_by, cost_kind, event_id, office_code, expense_type_id, vendor_id, description, amount, currency, due_date, stage, payment_kind, status, finance_office, waiting_since)
SELECT v.kind, (SELECT id FROM staff_members WHERE email='requester@example.invalid'), v.ck,
  (SELECT id FROM events WHERE name = v.ev), v.office, (SELECT id FROM fp_expense_types WHERE name = v.t LIMIT 1),
  (SELECT id FROM ops_vendors WHERE name = v.vendor), v.d, v.amt, v.cur, (current_date + v.days)::date, v.stage, 'full', v.status, v.fo, now()
FROM (VALUES
  ('vendor_payment','event','TEST Summit Dubai 2027',NULL,'Venue hire','TEST Venue Co','TEST: venue deposit',50000,'USD',14,'invoice_received','awaiting_internal','dubai'),
  ('vendor_payment','event','TEST Summit Dubai 2027',NULL,'Paid ads','TEST Ad Agency','TEST: LinkedIn ads, January',12000,'AED',7,'planned','planned','dubai'),
  ('vendor_payment','office',NULL,'dubai','Rent','TEST Venue Co','TEST: Dubai office rent',30000,'AED',10,'invoice_received','awaiting_finance','dubai'),
  ('vendor_payment','event','TEST Forum Mumbai 2027',NULL,'Printed collateral','TEST Print House','TEST: brochures',250000,'INR',21,'invoice_received','awaiting_board','dubai')
) v(kind, ck, ev, office, t, vendor, d, amt, cur, days, stage, status, fo)
WHERE NOT EXISTS (SELECT 1 FROM fp_requests r WHERE r.description = v.d);
