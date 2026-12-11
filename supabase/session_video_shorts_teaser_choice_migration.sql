-- Shorts: the producer chooses each clip's teaser BEFORE anything is built (11 Dec 2026).
-- The plan job now stops after finding the moments and writing 5 teaser options per clip; the proposal lives here until the producer approves
-- (shorts_status = 'teasers'); then the same job builds the shorts from it and clears it. Existing shorts are untouched until then.
alter table session_videos add column if not exists shorts_draft jsonb;
