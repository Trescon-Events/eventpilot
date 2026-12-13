-- Website Admin: content guard (rule checks on website text) — additive, idempotent. NOT YET APPLIED (needs Madhu's OK).
-- 1) website_admin_recipients: who is told about problems on THIS site (several people per site; separate from approvers).
-- 2) website_content_state: last scan of each page of the site (content hash + findings) so later scans only re-check changed pages and can alert on NEW problems only.
-- 3) event_sites.guidelines_fallback_event_id: an event whose approved reference docs are used for generating website text while this event has none of its own.
create table if not exists website_admin_recipients (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  staff_id uuid not null references staff_members(id) on delete cascade,
  added_by uuid references staff_members(id),
  created_at timestamptz not null default now(),
  unique (event_id, staff_id)
);
create table if not exists website_content_state (
  event_id uuid not null references events(id) on delete cascade,
  path text not null,
  content_hash text not null,
  findings jsonb not null default '[]'::jsonb,
  checked_at timestamptz not null default now(),
  primary key (event_id, path)
);
alter table website_admin_recipients enable row level security;
alter table website_content_state enable row level security;
alter table event_sites add column if not exists guidelines_fallback_event_id uuid references events(id);
-- After applying: update event_sites set guidelines_fallback_event_id = '293bde73-22c0-40f0-b621-6306c9266d6a' (DFS 2026) where event_id = '99e8beb4-ef74-4461-9bba-99cd5dcfd42b' (DFS 2027);
