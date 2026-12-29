-- Smart Data, release 1a (PRD docs/build_suggestions/smart-data.md): roles, settings, contacts, background jobs, lookups and the paid-call ledger.
-- New ld_ tables only. Nothing existing is changed. Server (service role) access only: RLS on, no policies.
-- Safe to run twice.

create table if not exists ld_roles (
  staff_id   uuid not null references staff_members(id) on delete cascade,
  role       text not null check (role in ('lookup', 'requester', 'drt_member', 'drt_lead', 'admin')),
  added_by   uuid references staff_members(id),
  added_at   timestamptz not null default now(),
  primary key (staff_id, role)
);

-- Backup manager, DRT lead "away", limits and provider order. Changed in Settings, never in code.
create table if not exists ld_settings (
  key        text primary key,
  value      jsonb not null,
  updated_by uuid references staff_members(id),
  updated_at timestamptz not null default now()
);

create table if not exists ld_categories (
  id         uuid primary key default gen_random_uuid(),
  l1         text not null,
  l2         text not null unique,
  hubspot_l2 text,                          -- HubSpot's exact option value. Empty = HubSpot has no such option, so it cannot be sent.
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists ld_companies (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  name_key     text not null default '',
  domain       text,
  website      text,
  country      text,
  industry     text,
  size_range   text,
  l2           text[] not null default '{}',
  extra        jsonb not null default '{}',  -- city, revenue, technologies, and an unconfirmed website (never used as fact)
  hubspot_id   text,
  source       text not null,
  legacy_id    text unique,
  enriched_at  timestamptz,
  last_used_at timestamptz not null default now(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create unique index if not exists uq_ld_companies_domain on ld_companies (domain) where domain is not null;
create index if not exists idx_ld_companies_name on ld_companies (name_key);

create table if not exists ld_contacts (
  id               uuid primary key default gen_random_uuid(),
  first_name       text,
  last_name        text,
  full_name        text not null default '',
  name_key         text not null default '',
  job_title        text,
  seniority        text,
  company_id       uuid references ld_companies(id) on delete set null,
  linkedin_url     text,
  linkedin_key     text,
  country          text,
  city             text,
  apollo_person_id text,
  hubspot_id       text,
  tags             text[] not null default '{}',
  extra            jsonb not null default '{}',
  source           text not null,
  legacy_id        text unique,
  enriched_at      timestamptz,
  last_used_at     timestamptz not null default now(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create unique index if not exists uq_ld_contacts_linkedin on ld_contacts (linkedin_key) where linkedin_key is not null;
create index if not exists idx_ld_contacts_name on ld_contacts (name_key, company_id);
create index if not exists idx_ld_contacts_company on ld_contacts (company_id);

create table if not exists ld_emails (
  id         uuid primary key default gen_random_uuid(),
  contact_id uuid not null references ld_contacts(id) on delete cascade,
  email      text not null check (email = lower(email)),
  status     text not null default 'unknown' check (status in ('good', 'risky', 'unknown', 'invalid')),
  source     text not null,
  checked_at timestamptz,
  checks     int not null default 0,
  former     boolean not null default false,   -- an address at an earlier employer
  created_at timestamptz not null default now(),
  unique (contact_id, email)
);
create index if not exists idx_ld_emails_email on ld_emails (email);

create table if not exists ld_phones (
  id          uuid primary key default gen_random_uuid(),
  contact_id  uuid not null references ld_contacts(id) on delete cascade,
  phone       text not null,
  kind        text,
  do_not_call boolean not null default false,
  source      text not null,
  checked_at  timestamptz,
  created_at  timestamptz not null default now(),
  unique (contact_id, phone)
);

create table if not exists ld_jobs (
  id           uuid primary key default gen_random_uuid(),
  kind         text not null,
  status       text not null default 'queued' check (status in ('queued', 'running', 'paused', 'done', 'failed', 'cancelled')),
  paused_why   text,
  payload      jsonb not null default '{}',
  created_by   uuid references staff_members(id),
  event_id     uuid references events(id) on delete set null,
  created_at   timestamptz not null default now(),
  finished_at  timestamptz
);

create table if not exists ld_job_items (
  id           uuid primary key default gen_random_uuid(),
  job_id       uuid not null references ld_jobs(id) on delete cascade,
  seq          int not null,
  input        jsonb not null,
  status       text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  attempts     int not null default 0,
  result       jsonb,
  contact_id   uuid references ld_contacts(id) on delete set null,
  error        text,
  heartbeat_at timestamptz,
  run_after    timestamptz not null default now(),
  finished_at  timestamptz,
  unique (job_id, seq)
);
create index if not exists idx_ld_job_items_open on ld_job_items (run_after) where status in ('queued', 'running');

create table if not exists ld_lookups (
  id           uuid primary key default gen_random_uuid(),
  staff_id     uuid references staff_members(id),   -- empty only for imported history of someone with no staff record
  event_id     uuid references events(id) on delete set null,
  input        jsonb not null,
  result       text check (result in ('found', 'partly_found', 'not_found', 'error')),
  contact_id   uuid references ld_contacts(id) on delete set null,
  wants_phone  boolean not null default false,
  from_records boolean not null default false,
  created_at   timestamptz not null default now()
);
create index if not exists idx_ld_lookups_staff on ld_lookups (staff_id, created_at desc);

-- Every paid call, written BEFORE it is made. call_key identifies "this detail for this person": while a row is
-- pending, succeeded or uncertain, the same detail cannot be bought again (the unique index enforces it).
create table if not exists ld_credit_log (
  id          uuid primary key default gen_random_uuid(),
  provider    text not null,
  operation   text not null,
  call_key    text not null,
  status      text not null default 'pending' check (status in ('pending', 'ok', 'failed', 'uncertain')),
  credits     numeric not null default 0,
  estimated   boolean not null default false,
  response    jsonb,
  error       text,
  provider_ref text,                          -- the provider's own request number, when its answer comes later (Apollo phones)
  staff_id    uuid references staff_members(id),
  event_id    uuid references events(id) on delete set null,
  contact_id  uuid references ld_contacts(id) on delete set null,
  job_id      uuid references ld_jobs(id) on delete set null,
  request_id  uuid,
  superseded  boolean not null default false,
  created_at  timestamptz not null default now(),
  finished_at timestamptz
);
create unique index if not exists uq_ld_credit_live on ld_credit_log (call_key) where status <> 'failed' and not superseded;
create index if not exists idx_ld_credit_when on ld_credit_log (created_at desc);

create index if not exists idx_ld_credit_contact on ld_credit_log (contact_id);

create table if not exists ld_audit (
  id         bigint generated always as identity primary key,
  staff_id   uuid references staff_members(id),
  event_id   uuid references events(id) on delete set null,
  action     text not null,
  detail     jsonb not null default '{}',
  created_at timestamptz not null default now()
);

-- Counts today's lookups and records the new one in one locked step, so two clicks cannot both take the last slot.
-- Returns the new lookup id, or null when the limit is reached. p_day_start is midnight in the business time zone.
create or replace function ld_claim_lookup(p_staff uuid, p_input jsonb, p_wants_phone boolean, p_limit int, p_phone_limit int, p_day_start timestamptz)
returns uuid language plpgsql as $$
declare v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('ld_lookup:' || p_staff::text, 0));
  if not p_wants_phone and (select count(*) from ld_lookups where staff_id = p_staff and not wants_phone and created_at >= p_day_start) >= p_limit then return null; end if;
  if p_wants_phone and (select count(*) from ld_lookups where staff_id = p_staff and wants_phone and created_at >= p_day_start) >= p_phone_limit then return null; end if;
  insert into ld_lookups (staff_id, input, wants_phone) values (p_staff, p_input, p_wants_phone) returning id into v_id;
  return v_id;
end $$;

-- The worker takes one item at a time. A running item with no heartbeat for 5 minutes belongs to a dead worker and is taken again.
create or replace function ld_claim_item() returns setof ld_job_items language sql as $$
  update ld_job_items i set status = 'running', attempts = i.attempts + 1, heartbeat_at = now()
  where i.id = (
    select c.id from ld_job_items c join ld_jobs j on j.id = c.job_id
    where j.status in ('queued', 'running')
      and ((c.status = 'queued' and c.run_after <= now()) or (c.status = 'running' and c.heartbeat_at < now() - interval '5 minutes'))
    order by c.run_after, c.seq
    for update of c skip locked limit 1)
  returning i.*;
$$;

-- Credits since a date, added up in the database: the log holds hundreds of thousands of rows.
create or replace function ld_usage(p_since timestamptz)
returns table (provider text, operation text, staff_id uuid, event_id uuid, calls bigint, credits numeric, estimated numeric, uncertain bigint) language sql stable as $$
  select provider, operation, staff_id, event_id, count(*), sum(credits), coalesce(sum(credits) filter (where estimated), 0), count(*) filter (where status = 'uncertain')
  from ld_credit_log where created_at >= p_since group by 1, 2, 3, 4;
$$;

do $$
declare t text;
begin
  foreach t in array array['ld_roles','ld_settings','ld_categories','ld_companies','ld_contacts','ld_emails','ld_phones','ld_jobs','ld_job_items','ld_lookups','ld_credit_log','ld_audit'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on table %I from anon, authenticated', t);
  end loop;
end $$;
revoke all on function ld_claim_lookup(uuid, jsonb, boolean, int, int, timestamptz) from public, anon, authenticated;
revoke all on function ld_claim_item() from public, anon, authenticated;
revoke all on function ld_usage(timestamptz) from public, anon, authenticated;
grant execute on function ld_claim_lookup(uuid, jsonb, boolean, int, int, timestamptz) to service_role;
grant execute on function ld_claim_item() to service_role;
grant execute on function ld_usage(timestamptz) to service_role;
