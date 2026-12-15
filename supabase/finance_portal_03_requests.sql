-- ─────────────────────────────────────────────────────────────────────────────
-- FINANCE PORTAL — Step 4 additions (requests and documents). Run after 01 and 02. Safe to run twice.
--   · fp_requests.finance_office : which office's finance reviewers check this request. For an office cost it is that
--     office; for an event or corporate cost it is the REQUESTER's office (reviewers cover the people of their office).
--   · fp_requests.restart_internal : set when a request that was sent back is edited in amount, currency, vendor or
--     type — after the requester resubmits it goes back to the internal step (PRD 3.1, "Editing").
--   · fp_documents can be VOIDED (a wrong file attached by mistake). The file and row are kept; only voided_at /
--     voided_by may ever change, and voided files are hidden from the lists.
-- ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE fp_requests ADD COLUMN IF NOT EXISTS finance_office TEXT REFERENCES fp_offices(code);
ALTER TABLE fp_requests ADD COLUMN IF NOT EXISTS restart_internal BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS fp_requests_office_idx ON fp_requests (finance_office);

ALTER TABLE fp_documents ADD COLUMN IF NOT EXISTS voided_at TIMESTAMPTZ;
ALTER TABLE fp_documents ADD COLUMN IF NOT EXISTS voided_by UUID REFERENCES staff_members(id);

CREATE OR REPLACE FUNCTION fp_documents_void_only() RETURNS trigger AS $$
BEGIN
  IF (to_jsonb(NEW) - 'voided_at' - 'voided_by') IS DISTINCT FROM (to_jsonb(OLD) - 'voided_at' - 'voided_by') THEN
    RAISE EXCEPTION 'Finance Portal documents cannot be edited; a wrong file can only be voided.';
  END IF;
  IF OLD.voided_at IS NOT NULL THEN
    RAISE EXCEPTION 'This document is already voided.';
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS fp_documents_no_update ON fp_documents;
DROP TRIGGER IF EXISTS fp_documents_void_only ON fp_documents;
CREATE TRIGGER fp_documents_void_only BEFORE UPDATE ON fp_documents FOR EACH ROW EXECUTE FUNCTION fp_documents_void_only();
