-- Website Admin module, foundation (2026-12-11). Idempotent: safe to run more than once. Apply manually in the Supabase SQL editor.
-- Who may open the module: admins, anyone with module_access 'website-admin' (tier user = editor), and the per-event approvers below.

create table if not exists website_admin_approvers (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  staff_id uuid not null references staff_members(id) on delete cascade,
  added_by uuid references staff_members(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (event_id, staff_id)
);

-- Append-only record of every change made through the module (who, what, before/after).
create table if not exists website_admin_audit (
  id bigint generated always as identity primary key,
  event_id uuid references events(id) on delete set null,
  actor_id uuid references staff_members(id) on delete set null,
  actor_name text,
  action text not null,
  target_type text,
  target_id text,
  before jsonb,
  after jsonb,
  note text,
  ip text,
  created_at timestamptz not null default now()
);
create index if not exists website_admin_audit_event_idx on website_admin_audit (event_id, created_at desc);

-- Every published state of a managed thing (tracking settings, SEO text, roster data...) is kept as a full snapshot, so any earlier date can be restored.
create table if not exists website_versions (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  kind text not null,                                  -- e.g. 'tracking', 'seo', 'banner', 'roster'
  snapshot jsonb not null,
  note text,
  status text not null default 'published' check (status in ('draft','pending','published','superseded','rejected')),
  created_by uuid references staff_members(id) on delete set null,
  approved_by uuid references staff_members(id) on delete set null,
  restored_from uuid references website_versions(id) on delete set null,
  created_at timestamptz not null default now(),
  published_at timestamptz
);
create index if not exists website_versions_lookup_idx on website_versions (event_id, kind, created_at desc);

-- The app talks to these tables only through the server (service role), so no public policies.
alter table website_admin_approvers enable row level security;
alter table website_admin_audit enable row level security;
alter table website_versions enable row level security;
