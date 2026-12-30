-- Smart Data phase 2A, release C (docs/build_suggestions/smart-data-phase-2a.md, sections 2 and 5): an event and a target on every lookup and
-- request, and client-approved speakers to the Data Research Team. Needs smart_data_2a_fields_migration.sql first. Only adds: columns, two tables,
-- and more allowed purposes. Server (service role) access only. Safe to run twice.

alter table ld_requests add column if not exists target_field  text references ld_fields(id);
alter table ld_requests add column if not exists target_values uuid[] not null default '{}';   -- what the requester chose; checked against the event's links when used
alter table ld_requests add column if not exists phone_reason  text;
alter table ld_requests drop constraint if exists ld_requests_purpose_check;
alter table ld_requests add constraint ld_requests_purpose_check check (purpose in ('delegate', 'bespoke_delegate', 'speaker', 'sponsor', 'partner', 'media', 'investor', 'startup', 'other'));

alter table ld_lookups add column if not exists umbrella_id uuid references event_umbrellas(id) on delete set null;
create index if not exists idx_ld_lookups_contact on ld_lookups (contact_id, created_at desc);

-- What a lookup was for. applied_at stays empty while the event has no confirmed target value: the tag is given when someone confirms one.
create table if not exists ld_lookup_targets (
  id          uuid primary key default gen_random_uuid(),
  lookup_id   uuid not null references ld_lookups(id) on delete cascade,
  event_id    uuid references events(id) on delete cascade,
  umbrella_id uuid references event_umbrellas(id) on delete cascade,
  field       text not null references ld_fields(id),
  value_ids   uuid[] not null default '{}',
  main        boolean not null default true,
  applied_at  timestamptz,
  created_at  timestamptz not null default now(),
  check ((event_id is null) <> (umbrella_id is null))
);
create index if not exists idx_ld_lookup_targets on ld_lookup_targets (lookup_id);
create index if not exists idx_ld_lookup_targets_waiting on ld_lookup_targets (field) where applied_at is null;

-- So that undoing a HubSpot send also takes back the tags it gave.
alter table ld_contact_targets add column if not exists request_id uuid references ld_requests(id) on delete set null;
create or replace function ld_keep_contact_targets() returns trigger language plpgsql as $$
declare v_keep uuid;
begin
  select i.keep_id into v_keep from ld_cleanup_items i join ld_cleanups c on c.id = i.cleanup_id
    where i.contact_id = old.id and i.kind = 'duplicate' and i.tick and i.result is null and i.keep_id is not null and c.status = 'approved' limit 1;
  if v_keep is not null then
    insert into ld_contact_targets (contact_id, value_id, event_id, umbrella_id, main, source, staff_id, request_id, created_at)
      select v_keep, value_id, event_id, umbrella_id, main, source, staff_id, request_id, created_at from ld_contact_targets where contact_id = old.id on conflict do nothing;
  end if;
  return old;
end $$;

-- Speakers the client approved, once each. The key makes a second press harmless, also when two people press at the same moment.
create table if not exists ld_proposal_speakers (
  candidate_id uuid primary key references speaker_proposal_candidates(id) on delete cascade,
  request_id   uuid references ld_requests(id) on delete cascade,   -- empty only for the moment it takes to create the request
  person_key   text not null,
  sent_by      uuid references staff_members(id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists idx_ld_proposal_speakers on ld_proposal_speakers (request_id);

alter table ld_lookup_targets enable row level security;
alter table ld_proposal_speakers enable row level security;
revoke all on ld_lookup_targets, ld_proposal_speakers from anon, authenticated;
grant all on ld_lookup_targets, ld_proposal_speakers to service_role;
