-- Smart Data, release 1b: data requests, HubSpot sending and the website finder's memory. Run after smart_data_core_migration.sql.
-- New ld_ tables, new columns on ld_ tables, and one new Task Manager type. Safe to run twice.

create table if not exists ld_requests (
  id              uuid primary key default gen_random_uuid(),
  number          int generated always as identity unique,
  name            text not null,
  event_id        uuid references events(id) on delete set null,
  umbrella_id     uuid references event_umbrellas(id) on delete set null,
  no_event_reason text,                          -- general data only
  purpose         text not null check (purpose in ('delegate', 'speaker', 'sponsor', 'partner', 'other')),
  brief           jsonb not null default '{}',   -- what they have, and the filters for who they want
  wanted          int,
  needed_by       date,
  wants_phone     boolean not null default false,
  notes           text,
  stage           text not null default 'submitted' check (stage in ('submitted', 'assigned', 'building', 'list_approval', 'enriching', 'drt_review', 'final_approval', 'delivering', 'delivered')),
  side            text check (side in ('sent_back', 'on_hold', 'cancelled')),
  side_note       text,
  approvals       jsonb not null default '{}',
  estimate        int not null default 0,
  requester_id    uuid not null references staff_members(id),
  assignee_id     uuid references staff_members(id),
  task_id         uuid references task_manager_tasks(id) on delete set null,
  lists           jsonb not null default '{}',   -- HubSpot list ids
  delivered_at    timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists idx_ld_requests_event on ld_requests (event_id);
create index if not exists idx_ld_requests_umbrella on ld_requests (umbrella_id);
create index if not exists idx_ld_requests_task on ld_requests (task_id);

create table if not exists ld_request_companies (
  id         uuid primary key default gen_random_uuid(),
  request_id uuid not null references ld_requests(id) on delete cascade,
  use        text not null check (use in ('at', 'exclude', 'similar')),
  key        text not null,
  name       text not null,
  domain     text,
  country    text,
  added_by   uuid references staff_members(id),
  created_at timestamptz not null default now(),
  unique (request_id, use, key)
);

create table if not exists ld_request_people (
  id          uuid primary key default gen_random_uuid(),
  request_id  uuid not null references ld_requests(id) on delete cascade,
  seq         int generated always as identity,
  key         text not null,                     -- one row per person per request
  input       jsonb not null,                    -- what was given, plus corrections typed by DRT
  contact_id  uuid references ld_contacts(id) on delete set null,
  status      text not null default 'listed' check (status in ('listed', 'enriching', 'ready', 'needs_completion', 'blocked', 'excluded', 'duplicate', 'dropped')),
  reasons     text[] not null default '{}',
  notes       text[] not null default '{}',
  l2          text[] not null default '{}',      -- the company's categories that matter for this request
  email_tries int not null default 0,
  tried_at    timestamptz,
  plan        jsonb,                             -- what sending would do, from the last HubSpot check
  choice      text check (choice in ('keep_hubspot_email')),
  hubspot_id  text,
  sent_at     timestamptz,
  send_error  text,
  added_by    uuid references staff_members(id),
  created_at  timestamptz not null default now(),
  unique (request_id, key)
);
create index if not exists idx_ld_request_people on ld_request_people (request_id, status, seq);
create index if not exists idx_ld_request_people_contact on ld_request_people (contact_id);

create table if not exists ld_request_files (
  id         uuid primary key default gen_random_uuid(),
  request_id uuid not null references ld_requests(id) on delete cascade,
  name       text not null,
  path       text not null,
  size       int not null,
  added_by   uuid references staff_members(id),
  created_at timestamptz not null default now()
);

-- Every HubSpot change, with the old value, so it can be explained and undone.
create table if not exists ld_hubspot_log (
  id         bigint generated always as identity primary key,
  request_id uuid references ld_requests(id) on delete set null,
  person_id  uuid references ld_request_people(id) on delete set null,
  object     text not null check (object in ('contact', 'company')),
  hubspot_id text not null,
  action     text not null check (action in ('create', 'update', 'undo')),
  changes    jsonb not null default '{}',        -- {field: {old, new}}
  undone_at  timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_ld_hubspot_log on ld_hubspot_log (request_id, person_id);

-- What the website finder decided, "not found" included.
create table if not exists ld_website_finds (
  name_key   text not null,
  country    text not null default '',
  domain     text,
  reason     text,
  checked_at timestamptz not null default now(),
  primary key (name_key, country)
);

alter table ld_jobs  add column if not exists request_id uuid references ld_requests(id) on delete cascade;
alter table ld_audit add column if not exists request_id uuid references ld_requests(id) on delete set null;
create index if not exists idx_ld_jobs_request on ld_jobs (request_id);
create index if not exists idx_ld_audit_request on ld_audit (request_id, id);
create index if not exists idx_ld_credit_request on ld_credit_log (request_id) where request_id is not null;

create or replace function ld_request_counts(p_ids uuid[]) returns table (request_id uuid, status text, n bigint, sent bigint, failed bigint) language sql stable as $$
  select request_id, status, count(*), count(sent_at), count(send_error) from ld_request_people where request_id = any(p_ids) group by 1, 2;
$$;
create or replace function ld_request_credits(p_ids uuid[]) returns table (request_id uuid, provider text, credits numeric) language sql stable as $$
  select request_id, provider, sum(credits) from ld_credit_log where request_id = any(p_ids) group by 1, 2;
$$;
create or replace function ld_usage_requests(p_since timestamptz) returns table (request_id uuid, calls bigint, credits numeric, estimated numeric) language sql stable as $$
  select request_id, count(*), sum(credits), coalesce(sum(credits) filter (where estimated), 0) from ld_credit_log where created_at >= p_since and request_id is not null group by 1;
$$;

-- Renames a category, or merges it into one that already exists, everywhere it is used here.
create or replace function ld_change_category(p_from text, p_to text) returns int language plpgsql as $$
declare n int;
begin
  if p_from = p_to or not exists (select 1 from ld_categories where l2 = p_from) then return 0; end if;
  if exists (select 1 from ld_categories where l2 = p_to) then update ld_categories set active = false where l2 = p_from;
  else update ld_categories set l2 = p_to where l2 = p_from; end if;
  update ld_companies set l2 = (select array_agg(distinct x) from unnest(array_replace(l2, p_from, p_to)) x), updated_at = now() where p_from = any(l2);
  get diagnostics n = row_count;
  update ld_request_people set l2 = (select array_agg(distinct x) from unnest(array_replace(l2, p_from, p_to)) x) where p_from = any(l2);
  update ld_requests set brief = jsonb_set(brief, '{l2}', (select jsonb_agg(distinct case when x = p_from then p_to else x end) from jsonb_array_elements_text(brief->'l2') x)) where brief->'l2' ? p_from;
  return n;
end $$;

insert into task_manager_task_types (label, sort_order, active)
select 'Data Request', coalesce((select max(sort_order) from task_manager_task_types), 0) + 1, true
where not exists (select 1 from task_manager_task_types where label = 'Data Request');

do $$
declare t text;
begin
  foreach t in array array['ld_requests','ld_request_companies','ld_request_people','ld_request_files','ld_hubspot_log','ld_website_finds'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on table %I from anon, authenticated', t);
  end loop;
  foreach t in array array['ld_request_counts(uuid[])','ld_request_credits(uuid[])','ld_usage_requests(timestamptz)','ld_change_category(text, text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', t);
    execute format('grant execute on function %s to service_role', t);
  end loop;
end $$;

-- Moves people to "enriching" and queues their work in one step, so a crash cannot leave someone waiting for a job that does not exist.
create or replace function ld_queue_people(p_request uuid, p_ids uuid[], p_from text[], p_staff uuid) returns int language plpgsql as $$
declare v_job uuid; n int;
begin
  perform 1 from ld_requests where id = p_request for update;
  insert into ld_jobs (kind, request_id, event_id, created_by, payload) select 'enrich', id, event_id, p_staff, jsonb_build_object('wantsPhone', wants_phone) from ld_requests where id = p_request returning id into v_job;
  with moved as (update ld_request_people set status = 'enriching', tried_at = now() where request_id = p_request and status = any(p_from) and (p_ids is null or id = any(p_ids)) returning id, seq)
  insert into ld_job_items (job_id, seq, input) select v_job, row_number() over (order by seq), jsonb_build_object('personId', id) from moved;
  get diagnostics n = row_count;
  if n = 0 then delete from ld_jobs where id = v_job; end if;
  return n;
end $$;
revoke all on function ld_queue_people(uuid, uuid[], text[], uuid) from public, anon, authenticated;
grant execute on function ld_queue_people(uuid, uuid[], text[], uuid) to service_role;
-- Adds people only while the list is open: a long upload cannot slip people in after someone has approved it.
create or replace function ld_add_people(p_request uuid, p_rows jsonb, p_staff uuid) returns int language plpgsql as $$
declare n int;
begin
  perform 1 from ld_requests where id = p_request and stage in ('submitted', 'assigned', 'building') and side is distinct from 'cancelled' and side is distinct from 'on_hold' for update;
  if not found then raise exception 'LIST_CLOSED'; end if;
  insert into ld_request_people (request_id, key, input, status, added_by)
    select p_request, r->>'key', r->'input', r->>'status', p_staff from jsonb_array_elements(p_rows) r on conflict (request_id, key) do nothing;
  get diagnostics n = row_count;
  update ld_requests set updated_at = clock_timestamp() where id = p_request;
  return n;
end $$;
-- People let back in after an exclusion, only onto a list that is still being built. Returns how many.
create or replace function ld_relist(p_request uuid, p_ids uuid[]) returns int language plpgsql as $$
declare n int;
begin
  perform 1 from ld_requests where id = p_request and stage in ('submitted', 'assigned', 'building') and side is distinct from 'cancelled' for update;
  if not found then return 0; end if;
  update ld_request_people set status = 'listed' where request_id = p_request and id = any(p_ids) and status = 'excluded';
  get diagnostics n = row_count;
  if n > 0 then update ld_requests set updated_at = clock_timestamp() where id = p_request; end if;
  return n;
end $$;
-- A HubSpot job and its one item together, so an empty job can never look finished. False: one is already waiting or running.
create or replace function ld_queue_hubspot(p_request uuid, p_kind text, p_staff uuid) returns boolean language plpgsql as $$
declare v_job uuid;
begin
  insert into ld_jobs (kind, request_id, event_id, created_by) select p_kind, id, event_id, p_staff from ld_requests where id = p_request returning id into v_job;
  insert into ld_job_items (job_id, seq, input) values (v_job, 1, jsonb_build_object('requestId', p_request));
  return true;
exception when unique_violation then return false;
end $$;
do $$ declare t text; begin
  foreach t in array array['ld_add_people(uuid, jsonb, uuid)', 'ld_relist(uuid, uuid[])', 'ld_queue_hubspot(uuid, text, uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', t);
    execute format('grant execute on function %s to service_role', t);
  end loop;
end $$;
-- One HubSpot job of each kind at a time per request.
create unique index if not exists uq_ld_jobs_request_live on ld_jobs (request_id, kind) where kind <> 'enrich' and status in ('queued', 'running', 'paused');
insert into storage.buckets (id, name, public, file_size_limit) values ('smart-data-files', 'smart-data-files', false, 26214400) on conflict (id) do nothing;
