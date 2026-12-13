-- Website Admin: "mark as accepted" for content-check findings — additive, idempotent. NOT YET APPLIED (needs Madhu's OK).
-- A finding (rule + the matched text) accepted for one page (path '/x/') or for the whole site (path '*') is no longer listed, counted or alerted on. Undo = delete the row.
create table if not exists website_content_accepted (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  path text not null,            -- '/page/' or '*' (everywhere on this site)
  rule_key text not null,
  match text not null,
  note text,
  accepted_by uuid references staff_members(id),
  created_at timestamptz not null default now(),
  unique (event_id, path, rule_key, match)
);
alter table website_content_accepted enable row level security;
