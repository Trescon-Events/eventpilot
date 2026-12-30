-- Smart Data phase 2A, release B (docs/build_suggestions/smart-data-phase-2a.md, sections 2.1 and 3): dropdown values kept in one place, and which
-- target value belongs to which event. New ld_ tables and functions, and one trigger on ld_contacts. Nothing existing is changed or removed
-- (ld_categories stays as it is, and is no longer read once the values are imported). Server (service role) access only. Safe to run twice.

create table if not exists ld_fields (
  id               text primary key,                       -- our own short name
  label            text not null,
  kind             text not null check (kind in ('target', 'l1', 'l2', 'industry', 'read')),   -- read: matched, never edited here
  contact_property text,                                   -- HubSpot's internal name on contacts
  company_property text,                                   -- and on companies, when the field exists there and is ours to manage
  sort             int not null default 0,
  imported_at      timestamptz,
  checked_at       timestamptz,
  check_error      text,
  nightly_on       date,                                   -- India day of the last nightly check
  first_write_by   uuid references staff_members(id) on delete set null,   -- the Super Admin saw before and after, and said yes
  first_write_at   timestamptz,
  lock_token       uuid,
  locked_until     timestamptz
);
insert into ld_fields (id, label, kind, contact_property, company_property, sort) values
  ('delegate',         'Delegate Target',         'target',   'delegate_target',         null,              1),
  ('bespoke_delegate', 'Bespoke Delegate Target', 'target',   'bespoke_delegate_target', null,              2),
  ('vendor',           'Vendor Target',           'target',   'vendor_target',           null,              3),
  ('speaker',          'Speaker Target',          'target',   'speaker_target',          null,              4),
  ('media',            'Media Target',            'target',   'media_target',            null,              5),
  ('partner',          'Partnership Target',      'target',   'partnership_target',      null,              6),
  ('investor',         'Investor Target',         'target',   'investor_target',         null,              7),
  ('startup',          'Startup Target',          'target',   'startup_target',          null,              8),
  ('l1',               'Sector (L1)',             'l1',       'industry_sector_l1',      'industry_sector', 9),
  ('l2',               'Sub-sector (L2)',         'l2',       'sub_industry_l2',         'sub_industry_l2', 10),
  ('industry',         'Industry',                'industry', 'industry_field',          null,              11),
  ('country',          'Country-list',            'read',     'country_list',            null,              12),
  ('seniority',        'Seniority',               'read',     'hs_seniority',            null,              13)
on conflict (id) do nothing;

create table if not exists ld_field_values (
  id             uuid primary key default gen_random_uuid(),
  field          text not null references ld_fields(id),
  label          text not null,                            -- what people see, and what ld_companies.l2 holds
  parent_id      uuid references ld_field_values(id),      -- the L1 of an L2. Empty = nobody has placed it yet, so it is not offered
  active         boolean not null default true,            -- false = retired: hidden from new choices, stays on every contact that has it
  variant        text check (variant in ('free', 'paid')),
  sort           int not null default 0,
  -- HubSpot's internal value never changes once made. absent = not in that object's list, and nobody asked for it to be.
  contact_value  text, contact_label text, contact_hidden boolean, contact_state text not null default 'absent' check (contact_state in ('absent', 'waiting', 'failed', 'in_sync')),
  company_value  text, company_label text, company_hidden boolean, company_state text not null default 'absent' check (company_state in ('absent', 'waiting', 'failed', 'in_sync')),
  flag           text check (flag in ('new', 'label', 'missing', 'hidden', 'shown')),   -- something changed in HubSpot, and a person has to decide
  flag_side      text check (flag_side in ('contact', 'company')),
  flagged_at     timestamptz,
  error          text,
  created_by     uuid references staff_members(id) on delete set null,
  updated_by     uuid references staff_members(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (field, contact_value),
  unique (field, company_value)
);
create index if not exists idx_ld_field_values_parent on ld_field_values (parent_id);

-- The whole list as it was in HubSpot just before a write.
create table if not exists ld_field_backups (
  id         bigint generated always as identity primary key,
  field      text not null references ld_fields(id),
  side       text not null check (side in ('contact', 'company')),
  property   text not null,
  options    jsonb not null,
  changes    jsonb not null default '[]',
  staff_id   uuid references staff_members(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists idx_ld_field_backups on ld_field_backups (field, side, id desc);

-- Which target value belongs to an event or umbrella, per role. An event may have a Free and a Paid value.
create table if not exists ld_event_targets (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid references events(id) on delete cascade,
  umbrella_id uuid references event_umbrellas(id) on delete cascade,
  field       text not null references ld_fields(id),
  value_id    uuid references ld_field_values(id),
  variant     text check (variant in ('free', 'paid')),
  status      text not null check (status in ('suggested', 'confirmed', 'rejected', 'none')),   -- none: this event needs no such target
  score       numeric,
  why         text,
  decided_by  uuid references staff_members(id) on delete set null,
  decided_at  timestamptz,
  created_at  timestamptz not null default now(),
  check ((event_id is null) <> (umbrella_id is null)),
  check ((status = 'none') = (value_id is null))
);
create unique index if not exists uq_ld_event_targets on ld_event_targets (coalesce(event_id, umbrella_id), field, coalesce(value_id, '00000000-0000-0000-0000-000000000000'));
-- At most one confirmed value for each role and kind (Free, Paid, or neither).
create unique index if not exists uq_ld_event_targets_confirmed on ld_event_targets (coalesce(event_id, umbrella_id), field, coalesce(variant, '')) where status in ('confirmed', 'none');

-- A person's tags: the target value, and the event it was for.
create table if not exists ld_contact_targets (
  id          uuid primary key default gen_random_uuid(),
  contact_id  uuid not null references ld_contacts(id) on delete cascade,
  value_id    uuid not null references ld_field_values(id),
  event_id    uuid references events(id) on delete set null,
  umbrella_id uuid references event_umbrellas(id) on delete set null,
  main        boolean not null default true,
  source      text not null check (source in ('import', 'lookup', 'request')),
  staff_id    uuid references staff_members(id) on delete set null,
  created_at  timestamptz not null default now()
);
create unique index if not exists uq_ld_contact_targets on ld_contact_targets (contact_id, value_id, coalesce(event_id, umbrella_id, '00000000-0000-0000-0000-000000000000'));
create index if not exists idx_ld_contact_targets_value on ld_contact_targets (value_id);

-- When the clean-up joins two records of one person, the tags go to the record that stays.
create or replace function ld_keep_contact_targets() returns trigger language plpgsql as $$
declare v_keep uuid;
begin
  select i.keep_id into v_keep from ld_cleanup_items i join ld_cleanups c on c.id = i.cleanup_id
    where i.contact_id = old.id and i.kind = 'duplicate' and i.tick and i.result is null and i.keep_id is not null and c.status = 'approved' limit 1;
  if v_keep is not null then
    insert into ld_contact_targets (contact_id, value_id, event_id, umbrella_id, main, source, staff_id, created_at)
      select v_keep, value_id, event_id, umbrella_id, main, source, staff_id, created_at from ld_contact_targets where contact_id = old.id on conflict do nothing;
  end if;
  return old;
end $$;
drop trigger if exists ld_keep_contact_targets on ld_contacts;
create trigger ld_keep_contact_targets before delete on ld_contacts for each row execute function ld_keep_contact_targets();

-- Changes what people see. Our records hold the L2 by its name, so they follow in the same step. Returns how many companies were updated.
create or replace function ld_rename_value(p_id uuid, p_label text, p_staff uuid) returns int language plpgsql as $$
declare v ld_field_values; n int := 0;
begin
  select * into v from ld_field_values where id = p_id for update;
  if not found or v.label = p_label then return 0; end if;
  update ld_field_values set label = p_label, updated_by = p_staff, updated_at = now(), error = null,
    contact_state = case when contact_state = 'absent' then 'absent' else 'waiting' end, company_state = case when company_state = 'absent' then 'absent' else 'waiting' end where id = p_id;
  if v.field = 'l2' then
    update ld_companies set l2 = array(select distinct unnest(array_replace(l2, v.label, p_label))), updated_at = now() where v.label = any(l2);
    get diagnostics n = row_count;
    update ld_request_people set l2 = array(select distinct unnest(array_replace(l2, v.label, p_label))) where v.label = any(l2);
  end if;
  if v.field in ('l1', 'l2') then
    update ld_requests set brief = jsonb_set(brief, array[v.field], (select jsonb_agg(distinct case when x = v.label then p_label else x end) from jsonb_array_elements_text(brief->v.field) x))
      where jsonb_typeof(brief->v.field) = 'array' and brief->v.field ? v.label;
  end if;
  return n;
end $$;

-- Imported tags such as "delegate: WAIS KL - Free" become proper tags where the value matches exactly one HubSpot value. The old text tags stay.
create or replace function ld_tag_matches() returns table (tag text, value_id uuid) language sql stable as $$
  with t as (select distinct unnest(tags) as tag from ld_contacts where tags <> '{}'),
  s as (select t.tag, split_part(t.tag, ': ', 1) as role, btrim(substr(t.tag, strpos(t.tag, ': ') + 2)) as word from t where strpos(t.tag, ': ') > 0),
  r as (select s.tag, s.word, m.field from s join (values ('delegate', 'delegate'), ('bespoke delegate', 'bespoke_delegate'), ('vendor', 'vendor'), ('sponsor', 'vendor'), ('speaker', 'speaker'), ('media', 'media'), ('partner', 'partner'), ('investor', 'investor'), ('startup', 'startup')) m(role, field) on m.role = s.role),
  hit as (select r.tag, v.id, btrim(v.contact_value) = r.word as by_value from r join ld_field_values v on v.field = r.field and (btrim(v.contact_value) = r.word or btrim(v.label) = r.word))
  -- HubSpot's internal value decides first; a name only when no internal value is the same.
  select h.tag, (array_agg(h.id))[1] from hit h where h.by_value or not exists (select 1 from hit k where k.tag = h.tag and k.by_value) group by h.tag having count(*) = 1;
$$;
create or replace function ld_adopt_tags() returns int language plpgsql as $$
declare n int;
begin
  insert into ld_contact_targets (contact_id, value_id, source) select distinct c.id, m.value_id, 'import' from ld_tag_matches() m join ld_contacts c on c.tags @> array[m.tag] on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
create or replace function ld_open_tags() returns table (tag text, people bigint) language sql stable as $$
  select x.tag, count(*) from ld_contacts c, unnest(c.tags) x(tag) where not exists (select 1 from ld_tag_matches() m where m.tag = x.tag) group by 1 order by 2 desc;
$$;

create or replace function ld_country_counts() returns table (country text, people bigint) language sql stable as $$
  select btrim(country), count(*) from ld_contacts where btrim(coalesce(country, '')) <> '' group by 1 order by 2 desc;
$$;

do $$
declare t text;
begin
  foreach t in array array['ld_fields', 'ld_field_values', 'ld_field_backups', 'ld_event_targets', 'ld_contact_targets'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on table %I from anon, authenticated', t);
    execute format('grant all on table %I to service_role', t);
  end loop;
  foreach t in array array['ld_rename_value(uuid, text, uuid)', 'ld_tag_matches()', 'ld_adopt_tags()', 'ld_open_tags()', 'ld_country_counts()', 'ld_keep_contact_targets()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', t);
    execute format('grant execute on function %s to service_role', t);
  end loop;
end $$;

-- Madhu, 30 Dec 2026: leave these four events without targets until the right one is confirmed. Released on the Events and targets page.
insert into ld_settings (key, value) values ('targetHolds', '{
  "e1c8b4ee-7811-4674-9b00-f92946af9144": "HubSpot has a Manufacturing show in Delhi, EventPilot has it in Mumbai. Which city is right?",
  "9cf3194b-60ed-451c-8aa4-da9fd47fd74d": "HubSpot has a Cyber Security show in Mumbai, EventPilot has it in Delhi. Which city is right?",
  "8b645e49-697f-4d0f-9de3-4c4614175f39": "This event is in EventPilot twice: 25 March 2027 and 5 December 2026. Which one is right?",
  "a84ad79c-cf66-4ef1-a5de-ab24bfa3948b": "This event is in EventPilot twice: 25 March 2027 and 5 December 2026. Which one is right?"
}'::jsonb) on conflict (key) do nothing;
