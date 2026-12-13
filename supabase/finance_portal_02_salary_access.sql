-- ─────────────────────────────────────────────────────────────────────────────
-- SALARY ACCESS — who may open salary, payroll and anything built from salary.
-- Rule (Madhu, 13 Dec 2026): ONLY Board members, plus specific extra people the Board adds. Nobody else —
-- not admins, not the old 'finance' role, not the HR department.
--   · Board member  = an active 'board_approver' row in fp_role_assignments
--   · Extra person  = an active row in hr_salary_access_grants (below)
-- Run AFTER finance_portal_01_core.sql (uses its no-delete trigger function). Safe to run twice.
-- Holds NO salary figures — only who is allowed to see them.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS hr_salary_access_grants (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id    UUID NOT NULL REFERENCES staff_members(id),
  note        TEXT,
  active      BOOLEAN NOT NULL DEFAULT true,
  granted_by  UUID REFERENCES staff_members(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_by    UUID REFERENCES staff_members(id),
  ended_at    TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS hr_salary_grants_one_active ON hr_salary_access_grants (staff_id) WHERE active;
ALTER TABLE hr_salary_access_grants ENABLE ROW LEVEL SECURITY;       -- no policies: server routes only
DROP TRIGGER IF EXISTS hr_salary_access_grants_no_delete ON hr_salary_access_grants;
CREATE TRIGGER hr_salary_access_grants_no_delete BEFORE DELETE ON hr_salary_access_grants
  FOR EACH ROW EXECUTE FUNCTION fp_block_delete();

-- Starting Board: Madhu (named as a Board member in the PRD). Other Board members are added by a Board member
-- in the portal once it is built. Without at least one Board member nobody could open salary, so seed this one.
INSERT INTO fp_role_assignments (staff_id, role, granted_by)
SELECT s.id, 'board_approver', s.id FROM staff_members s
WHERE lower(s.email) = 'md@tresconglobal.com'
  AND NOT EXISTS (SELECT 1 FROM fp_role_assignments r WHERE r.staff_id = s.id AND r.role = 'board_approver' AND r.active);
