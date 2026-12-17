-- Email Senders (Marketing module), Phase 1 foundation (2026-12-17). Idempotent: safe to run more than once.
-- Registry + health data for every domain and mailbox EventPilot sends mail from. Advisory only; nothing here blocks sending.
-- The app reads/writes these tables only through the server (service role), so no public policies.

create table if not exists email_tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  default_domain text,
  provider text not null default 'microsoft365',
  admin_contact text,
  licences_total int,
  licences_used int,
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists email_domains (
  id uuid primary key default gen_random_uuid(),
  domain text not null unique,
  kind text not null default 'other' check (kind in ('main_event','outreach','transactional','other')),
  audience text not null default 'none' check (audience in ('commercial','delegates','both','none')),
  purpose text,
  tenant_id uuid references email_tenants(id) on delete set null,
  registrar text,
  dns_host text,
  dns_editor text check (dns_editor in ('us','difc','vendor')),
  expiry_date date,
  auto_renew boolean,
  owner_staff_id uuid references staff_members(id) on delete set null,
  lifecycle text not null default 'planned' check (lifecycle in ('planned','setting_up','warming','active','retired')),
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists email_mailboxes (
  id uuid primary key default gen_random_uuid(),
  domain_id uuid not null references email_domains(id) on delete cascade,
  address text not null unique,
  display_name text,
  person text,
  audience text not null default 'none' check (audience in ('commercial','delegates','none')),
  licence_state text not null default 'licensed' check (licence_state in ('licensed','shared','none')),
  warmup_tool text,
  warmup_started_at date,
  warmup_days int not null default 28,
  daily_limit int,
  lifecycle text not null default 'planned' check (lifecycle in ('planned','setting_up','warming','active','retired')),
  notes text,
  created_at timestamptz not null default now()
);
create index if not exists email_mailboxes_domain_idx on email_mailboxes (domain_id);

-- A sender (domain or mailbox) serving an event. Many-to-many, one role per link.
create table if not exists email_sender_links (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  domain_id uuid references email_domains(id) on delete cascade,
  mailbox_id uuid references email_mailboxes(id) on delete cascade,
  role text not null check (role in ('closely','hubspot_bulk','transactional')),
  status text not null default 'active' check (status in ('active','ended')),
  reason text,
  created_by uuid references staff_members(id) on delete set null,
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  check ((domain_id is not null)::int + (mailbox_id is not null)::int = 1)
);
create index if not exists email_sender_links_event_idx on email_sender_links (event_id);

create table if not exists email_dns_checks (
  id bigint generated always as identity primary key,
  domain_id uuid not null references email_domains(id) on delete cascade,
  checked_at timestamptz not null default now(),
  mx_ok boolean, spf jsonb, dkim jsonb, dmarc jsonb, raw jsonb, score int
);
create index if not exists email_dns_checks_domain_idx on email_dns_checks (domain_id, checked_at desc);

create table if not exists email_blocklist_checks (
  id bigint generated always as identity primary key,
  domain_id uuid not null references email_domains(id) on delete cascade,
  checked_at timestamptz not null default now(),
  lists_checked int, listed jsonb, ok boolean
);
create index if not exists email_blocklist_checks_domain_idx on email_blocklist_checks (domain_id, checked_at desc);

create table if not exists email_reputation_readings (
  id bigint generated always as identity primary key,
  domain_id uuid not null references email_domains(id) on delete cascade,
  source text not null check (source in ('postmaster','snds','mailivery')),
  metric text not null, value text,
  read_at timestamptz not null default now()
);
create index if not exists email_reputation_domain_idx on email_reputation_readings (domain_id, read_at desc);

create table if not exists email_alerts (
  id uuid primary key default gen_random_uuid(),
  entity_type text not null check (entity_type in ('domain','mailbox','tenant')),
  entity_id uuid,
  type text not null,
  severity text not null default 'warning' check (severity in ('info','warning','critical')),
  title text not null,
  what_happened text, why_it_matters text, fix_steps text,
  opened_at timestamptz not null default now(),
  resolved_at timestamptz,
  notified_at timestamptz
);
create index if not exists email_alerts_open_idx on email_alerts (resolved_at, opened_at desc);

-- Encrypted mailbox passwords (filled in a later slice; reveal is admin-only and logged).
create table if not exists email_vault_entries (
  id uuid primary key default gen_random_uuid(),
  mailbox_id uuid not null unique references email_mailboxes(id) on delete cascade,
  encrypted_password text not null,
  set_by uuid references staff_members(id) on delete set null,
  set_at timestamptz not null default now()
);
create table if not exists email_vault_reveals (
  id bigint generated always as identity primary key,
  entry_id uuid not null references email_vault_entries(id) on delete cascade,
  revealed_by uuid references staff_members(id) on delete set null,
  revealed_at timestamptz not null default now(),
  reason text not null
);

-- Append-only change history for everything above.
create table if not exists email_audit (
  id bigint generated always as identity primary key,
  actor_id uuid references staff_members(id) on delete set null,
  actor_name text,
  action text not null,
  entity text not null,
  entity_id text,
  before jsonb, after jsonb, reason text,
  created_at timestamptz not null default now()
);
create index if not exists email_audit_entity_idx on email_audit (entity, entity_id, created_at desc);

alter table email_tenants enable row level security;
alter table email_domains enable row level security;
alter table email_mailboxes enable row level security;
alter table email_sender_links enable row level security;
alter table email_dns_checks enable row level security;
alter table email_blocklist_checks enable row level security;
alter table email_reputation_readings enable row level security;
alter table email_alerts enable row level security;
alter table email_vault_entries enable row level security;
alter table email_vault_reveals enable row level security;
alter table email_audit enable row level security;
