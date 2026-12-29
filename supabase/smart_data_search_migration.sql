-- Smart Data, release 2: finding companies and people. Run after smart_data_requests_migration.sql.
-- New ld_ tables, one new column on ld_requests, one index. Safe to run twice.

alter table ld_requests add column if not exists search jsonb not null default '{}';   -- the filters last used for this request

-- One place companies were looked for: a directory link, a file, a company search, or companies similar to a list.
create table if not exists ld_sources (
  id         uuid primary key default gen_random_uuid(),
  request_id uuid not null references ld_requests(id) on delete cascade,
  kind       text not null check (kind in ('link', 'file', 'search', 'similar')),
  label      text not null,                      -- the link, the file name, or the search in words
  file_id    uuid references ld_request_files(id) on delete set null,
  status     text not null default 'reading' check (status in ('reading', 'done', 'failed')),
  notes      text[] not null default '{}',       -- what was not read, in words
  added_as   text check (added_as in ('at', 'exclude', 'similar')),
  added_by   uuid references staff_members(id),
  created_at timestamptz not null default now()
);
create index if not exists idx_ld_sources on ld_sources (request_id, created_at);

-- What was found there, for DRT to look through before it is used.
create table if not exists ld_source_companies (
  id         uuid primary key default gen_random_uuid(),
  source_id  uuid not null references ld_sources(id) on delete cascade,
  seq        int generated always as identity,
  key        text not null,
  name       text not null,
  domain     text,
  country    text,
  page       text,                               -- the company's own page inside the directory
  info       text,                               -- industry or size, or why it looks like a poor match
  keep       boolean not null default true,
  created_at timestamptz not null default now(),
  unique (source_id, key)
);
create index if not exists idx_ld_source_companies on ld_source_companies (source_id, seq);

-- People who must not be contacted for this event, by LinkedIn link. Companies to leave out stay in ld_request_companies.
-- Both apply to every request of the same event.
create table if not exists ld_exclusions (
  id           uuid primary key default gen_random_uuid(),
  request_id   uuid not null references ld_requests(id) on delete cascade,
  linkedin_key text not null,
  added_by     uuid references staff_members(id),
  created_at   timestamptz not null default now(),
  unique (request_id, linkedin_key)
);

create index if not exists idx_ld_contacts_apollo on ld_contacts (apollo_person_id) where apollo_person_id is not null;

-- Every open request that shares an event with this one: the same event, its umbrella, or the umbrella's other requests for the whole umbrella.
create or replace function ld_same_event(p_request uuid) returns setof uuid language sql stable as $$
  with me as (select r.id, r.event_id, coalesce(r.umbrella_id, e.umbrella_id) as umbrella from ld_requests r left join events e on e.id = r.event_id where r.id = p_request)
  select r.id from ld_requests r left join events e on e.id = r.event_id, me
  where r.id = me.id or (r.side is distinct from 'cancelled' and (r.event_id = me.event_id or r.umbrella_id = me.umbrella or (me.event_id is null and e.umbrella_id = me.umbrella)));
$$;

-- A background job and its items together, so an empty job can never look finished. False: one of this kind is already waiting or running.
-- Null: the list was closed, held or cancelled a moment ago, so no work may start.
create or replace function ld_queue_work(p_request uuid, p_kind text, p_items jsonb, p_staff uuid) returns boolean language plpgsql as $$
declare v_job uuid;
begin
  if jsonb_array_length(p_items) = 0 then return false; end if;
  perform 1 from ld_requests where id = p_request and stage in ('submitted', 'assigned', 'building') and side is distinct from 'cancelled' and side is distinct from 'on_hold' for update;
  if not found then return null; end if;
  insert into ld_jobs (kind, request_id, event_id, created_by) select p_kind, id, event_id, p_staff from ld_requests where id = p_request returning id into v_job;
  insert into ld_job_items (job_id, seq, input) select v_job, n, x || jsonb_build_object('requestId', p_request) from jsonb_array_elements(p_items) with ordinality as t(x, n);
  return true;
exception when unique_violation then return false;
end $$;

-- More items for a job that is running. Asking twice adds nothing twice.
create or replace function ld_add_items(p_job uuid, p_from int, p_items jsonb) returns void language sql as $$
  insert into ld_job_items (job_id, seq, input) select p_job, p_from + n, x from jsonb_array_elements(p_items) with ordinality as t(x, n) on conflict (job_id, seq) do nothing;
$$;

do $$
declare t text;
begin
  foreach t in array array['ld_sources', 'ld_source_companies', 'ld_exclusions'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon, authenticated', t);
  end loop;
  foreach t in array array['ld_same_event(uuid)', 'ld_queue_work(uuid, text, jsonb, uuid)', 'ld_add_items(uuid, int, jsonb)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', t);
    execute format('grant execute on function %s to service_role', t);
  end loop;
end $$;
