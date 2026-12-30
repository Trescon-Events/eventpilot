-- Smart Data: Field mapping page and the weekly check of Apollo's and Lusha's field names (30 Dec 2026). Additive only: one new table and three functions.
-- The choices made on the page are kept in ld_settings.

-- Our own words for industry and seniority with the number of records, so the ones HubSpot does not have can be matched by a person.
create or replace function ld_value_counts(p_field text) returns table (value text, records bigint) language sql stable as $$
  select btrim(v), count(*) from (
    select industry as v from ld_companies where p_field = 'industry'
    union all select seniority from ld_contacts where p_field = 'seniority'
  ) x where btrim(coalesce(v, '')) <> '' group by 1 order by 2 desc;
$$;

-- Which fields the providers' answers have. Field names and counts only, never anyone's details. The path '' counts the answers themselves.
create table if not exists ld_provider_fields (
  provider text not null, path text not null,
  keys_before bigint not null default 0, filled_before bigint not null default 0,   -- up to the last check
  keys_now bigint not null default 0, filled_now bigint not null default 0,         -- since the last check
  first_seen timestamptz not null default now(), last_seen timestamptz not null default now(),
  primary key (provider, path)
);
alter table ld_provider_fields enable row level security;

create or replace function ld_saw_fields(p_provider text, p_keys text[], p_filled text[]) returns void language sql as $$
  insert into ld_provider_fields as f (provider, path, keys_now, filled_now)
    select p_provider, k, 1, (k = '' or k = any(p_filled))::int from (select distinct unnest(array_append(p_keys, '')) as k) x order by k
  on conflict (provider, path) do update set keys_now = f.keys_now + 1, filled_now = f.filled_now + excluded.filled_now, last_seen = now();
$$;
create or replace function ld_close_provider_week(p_provider text) returns void language sql as $$
  update ld_provider_fields set keys_before = keys_before + keys_now, filled_before = filled_before + filled_now, keys_now = 0, filled_now = 0 where provider = p_provider;
$$;

do $$
declare t text;
begin
  revoke all on table ld_provider_fields from anon, authenticated;
  grant all on table ld_provider_fields to service_role;
  foreach t in array array['ld_value_counts(text)', 'ld_saw_fields(text, text[], text[])', 'ld_close_provider_week(text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', t);
    execute format('grant execute on function %s to service_role', t);
  end loop;
end $$;
