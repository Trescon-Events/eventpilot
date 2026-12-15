-- Finance Portal Release 1b, step 12: the Staff Portal's approved event budget and its currency, stored on the event (read-only in EventPilot).
-- The old events.cost_budget belongs to the Commercial module and stays as it is. Nothing is dropped or rewritten.
ALTER TABLE events ADD COLUMN IF NOT EXISTS sp_budget   NUMERIC(14,2);
ALTER TABLE events ADD COLUMN IF NOT EXISTS sp_currency TEXT;
COMMENT ON COLUMN events.sp_budget   IS 'Approved total budget from the Staff Portal (synced, read-only here)';
COMMENT ON COLUMN events.sp_currency IS 'Currency of sp_budget, from the Staff Portal';
