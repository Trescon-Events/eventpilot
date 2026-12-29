-- Smart Data, release 3 (PRD 9.3): the monthly clean-up. It only proposes. Nothing is removed until the DRT lead or backup manager approves.
-- New ld_ tables and functions only. Nothing in HubSpot is touched. Safe to run twice.

create table if not exists ld_cleanups (
  id          uuid primary key default gen_random_uuid(),
  month       text not null unique,               -- 2027-01: one proposal a month
  status      text not null default 'proposed' check (status in ('proposed', 'approved', 'done', 'dismissed', 'expired')),
  decided_by  uuid references staff_members(id),
  decided_at  timestamptz,
  finished_at timestamptz,
  created_at  timestamptz not null default now()
);

create table if not exists ld_cleanup_items (
  id         bigint generated always as identity primary key,
  cleanup_id uuid not null references ld_cleanups(id) on delete cascade,
  kind       text not null check (kind in ('duplicate', 'old', 'in_hubspot', 'incomplete')),
  contact_id uuid references ld_contacts(id) on delete set null,
  keep_id    uuid references ld_contacts(id) on delete set null,   -- duplicates: the record that stays
  why        text,
  tick       boolean not null default true,
  result     text check (result in ('removed', 'merged', 'skipped')),
  unique (cleanup_id, contact_id)
);
create index if not exists idx_ld_cleanup_items on ld_cleanup_items (cleanup_id, kind, id);
create index if not exists idx_ld_cleanup_items_contact on ld_cleanup_items (contact_id);
create index if not exists idx_ld_cleanup_items_keep on ld_cleanup_items (keep_id);
create index if not exists idx_ld_lookups_contact on ld_lookups (contact_id);
create index if not exists idx_ld_job_items_contact on ld_job_items (contact_id);

-- When each contact was last used: enriched, looked up, or on a request. "Busy" ones are on a request that is still open and are never proposed.
create or replace function ld_last_use(p_ids uuid[] default null) returns table (contact_id uuid, at timestamptz, busy boolean) language sql stable as $$
  select c.id, greatest(c.last_used_at, l.at, p.at), coalesce(p.busy, false)
  from ld_contacts c
  left join (select x.contact_id, max(x.created_at) as at from ld_lookups x where x.contact_id is not null and (p_ids is null or x.contact_id = any(p_ids)) group by 1) l on l.contact_id = c.id
  left join (select x.contact_id, max(greatest(x.created_at, x.tried_at, x.sent_at, r.delivered_at)) as at, bool_or(r.stage <> 'delivered' and r.side is distinct from 'cancelled') as busy
             from ld_request_people x join ld_requests r on r.id = x.request_id where x.contact_id is not null and (p_ids is null or x.contact_id = any(p_ids)) group by 1) p on p.contact_id = c.id
  where p_ids is null or c.id = any(p_ids)
$$;

-- Makes this month's proposal. Returns its id, or null when the month already has one.
create or replace function ld_propose_cleanup(p_month text) returns uuid language plpgsql as $$
declare v uuid;
begin
  insert into ld_cleanups (month) values (p_month) on conflict (month) do nothing returning id into v;
  if v is null then return null; end if;
  -- An earlier proposal nobody decided on is out of date now.
  delete from ld_cleanup_items i using ld_cleanups c where c.id = i.cleanup_id and c.status = 'proposed' and c.id <> v;
  update ld_cleanups set status = 'expired', finished_at = now() where status = 'proposed' and id <> v;

  create temp table t_use on commit drop as select * from ld_last_use();
  create unique index on t_use (contact_id);
  create temp table t_rank on commit drop as
    select c.id, c.name_key, c.company_id, c.linkedin_key,
      row_number() over (order by (c.linkedin_key is not null) desc, (g.contact_id is not null) desc, c.enriched_at desc nulls last, c.created_at, c.id) as r
    from ld_contacts c left join (select distinct contact_id from ld_emails where status = 'good') g on g.contact_id = c.id where position(' ' in c.name_key) > 0;
  create unique index on t_rank (id);
  create index on t_rank (name_key);
  analyze t_use; analyze t_rank;

  -- Two records with the same name, compared once. The same address as well makes it one person.
  create temp table t_pair on commit drop as
    select b.id as contact_id, a.id as keep_id, a.r, (a.linkedin_key is null or b.linkedin_key is null) as one_link, a.company_id = b.company_id as same_company,
      exists (select 1 from ld_emails x join ld_emails y on y.email = x.email where x.contact_id = b.id and y.contact_id = a.id) as same_email
    from t_rank b join t_rank a on a.name_key = b.name_key and a.r < b.r join t_use u on u.contact_id = b.id and not u.busy;
  insert into ld_cleanup_items (cleanup_id, kind, contact_id, keep_id, why)
    select distinct on (contact_id) v, 'duplicate', contact_id, keep_id, 'Same name and email' from t_pair where same_email and one_link order by contact_id, r;
  -- A record that stays for one pair is not itself removed in another.
  delete from ld_cleanup_items i where i.cleanup_id = v and exists (select 1 from ld_cleanup_items k where k.cleanup_id = v and k.keep_id = i.contact_id);

  insert into ld_cleanup_items (cleanup_id, kind, contact_id, why)
  select v, x.kind, x.id, 'Last used ' || to_char(x.at, 'DD Mon YYYY') from (
    select c.id, u.at, case when u.at < now() - interval '12 months' then 'old'
                            when c.hubspot_id is not null and u.at < now() - interval '90 days' then 'in_hubspot'
                            when e.contact_id is null and u.at < now() - interval '90 days' then 'incomplete' end as kind
    from ld_contacts c join t_use u on u.contact_id = c.id and not u.busy left join (select distinct contact_id from ld_emails where status <> 'invalid') e on e.contact_id = c.id
  ) x where x.kind is not null and not exists (select 1 from ld_cleanup_items i where i.cleanup_id = v and i.contact_id = x.id) and not exists (select 1 from ld_cleanup_items i where i.cleanup_id = v and i.keep_id = x.id);

  -- The same name at the same company, or the same address with two LinkedIn profiles, may be two people. Only suggested, and never ticked by the app.
  insert into ld_cleanup_items (cleanup_id, kind, contact_id, keep_id, why, tick)
    select distinct on (contact_id) v, 'duplicate', contact_id, keep_id, case when same_email then 'Same name and email, but two LinkedIn profiles' else 'Same name and company' end, false
    from t_pair p where (same_email or same_company) and not exists (select 1 from ld_cleanup_items i where i.cleanup_id = v and i.contact_id = p.contact_id) and not exists (select 1 from ld_cleanup_items i where i.cleanup_id = v and i.contact_id = p.keep_id)
    order by contact_id, same_email desc, r;
  delete from ld_cleanup_items i where i.cleanup_id = v and not i.tick and exists (select 1 from ld_cleanup_items k where k.cleanup_id = v and k.keep_id = i.contact_id);
  drop table t_use; drop table t_rank; drop table t_pair;
  return v;
end $$;

create or replace function ld_cleanup_counts(p_id uuid) returns table (kind text, total bigint, ticked bigint, removed bigint, merged bigint, skipped bigint) language sql stable as $$
  select kind, count(*), count(*) filter (where tick), count(*) filter (where result = 'removed'), count(*) filter (where result = 'merged'), count(*) filter (where result = 'skipped') from ld_cleanup_items where cleanup_id = p_id group by 1
$$;

-- Ticks or unticks some people, or a whole kind. Only while the proposal is open.
create or replace function ld_tick_cleanup(p_id uuid, p_kind text, p_items bigint[], p_on boolean) returns boolean language plpgsql as $$
begin
  perform 1 from ld_cleanups where id = p_id and status = 'proposed' for update;
  if not found then return false; end if;
  update ld_cleanup_items set tick = p_on where cleanup_id = p_id and (case when p_items is null then kind = p_kind else id = any(p_items) end);
  return true;
end $$;

-- Approves exactly the number the person was looking at. Someone else's change in between is refused.
create or replace function ld_approve_cleanup(p_id uuid, p_staff uuid, p_ticked int) returns boolean language plpgsql as $$
begin
  perform 1 from ld_cleanups where id = p_id and status = 'proposed' for update;
  if not found or p_ticked < 1 or (select count(*) from ld_cleanup_items where cleanup_id = p_id and tick) <> p_ticked then return false; end if;
  update ld_cleanups set status = 'approved', decided_by = p_staff, decided_at = now() where id = p_id;
  return true;
end $$;

-- Does a part of an APPROVED clean-up and returns how many it handled. Anyone used since the proposal is left alone.
create or replace function ld_run_cleanup(p_id uuid, p_limit int) returns int language plpgsql as $$
declare v_made timestamptz; n int := 0; i record; u record; b record;
begin
  select created_at into v_made from ld_cleanups where id = p_id and status = 'approved' for update;
  if not found then return 0; end if;
  for i in select * from ld_cleanup_items where cleanup_id = p_id and tick and result is null order by id limit p_limit loop
    n := n + 1;
    perform 1 from ld_contacts where id = i.contact_id for update;
    if not found then update ld_cleanup_items set result = 'skipped' where id = i.id; continue; end if;
    select * into u from ld_last_use(array[i.contact_id]);
    if u.busy or u.at > v_made then update ld_cleanup_items set result = 'skipped' where id = i.id; continue; end if;
    if i.kind = 'duplicate' then
      perform 1 from ld_contacts where id = i.keep_id for update;
      if not found then update ld_cleanup_items set result = 'skipped' where id = i.id; continue; end if;
      insert into ld_emails (contact_id, email, status, source, checked_at, checks, former, created_at) select i.keep_id, email, status, source, checked_at, checks, former, created_at from ld_emails where contact_id = i.contact_id on conflict (contact_id, email) do nothing;
      insert into ld_phones (contact_id, phone, kind, do_not_call, source, checked_at, created_at) select i.keep_id, phone, kind, do_not_call, source, checked_at, created_at from ld_phones where contact_id = i.contact_id on conflict (contact_id, phone) do update set do_not_call = ld_phones.do_not_call or excluded.do_not_call;
      update ld_request_people set contact_id = i.keep_id where contact_id = i.contact_id;
      update ld_lookups set contact_id = i.keep_id where contact_id = i.contact_id;
      update ld_credit_log set contact_id = i.keep_id where contact_id = i.contact_id;
      select * into b from ld_contacts where id = i.contact_id;
      update ld_contacts set linkedin_key = null where id = i.contact_id;   -- the link is unique, and may move to the record that stays
      update ld_contacts k set linkedin_url = case when k.linkedin_key is null then coalesce(b.linkedin_url, k.linkedin_url) else k.linkedin_url end, linkedin_key = coalesce(k.linkedin_key, b.linkedin_key),
        company_id = coalesce(k.company_id, b.company_id), job_title = case when k.company_id is null or k.company_id = b.company_id then coalesce(k.job_title, b.job_title) else k.job_title end,
        country = coalesce(k.country, b.country), city = coalesce(k.city, b.city), apollo_person_id = coalesce(k.apollo_person_id, b.apollo_person_id), hubspot_id = coalesce(k.hubspot_id, b.hubspot_id),
        tags = array(select distinct unnest(k.tags || b.tags)), last_used_at = greatest(k.last_used_at, b.last_used_at), updated_at = now() where k.id = i.keep_id;
    else
      -- The credit log keeps who, when and how much. The personal details in the old answers go with the contact.
      update ld_credit_log set response = null, superseded = true where contact_id = i.contact_id and created_at < now() - interval '90 days';
    end if;
    delete from ld_contacts where id = i.contact_id;
    update ld_cleanup_items set result = case when i.kind = 'duplicate' then 'merged' else 'removed' end where id = i.id;
  end loop;
  if n = 0 then update ld_cleanups set status = 'done', finished_at = now() where id = p_id; end if;
  return n;
end $$;

do $$ declare t text; begin
  foreach t in array array['ld_cleanups', 'ld_cleanup_items'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on table %I from anon, authenticated', t);
  end loop;
  foreach t in array array['ld_last_use(uuid[])', 'ld_propose_cleanup(text)', 'ld_cleanup_counts(uuid)', 'ld_tick_cleanup(uuid, text, bigint[], boolean)', 'ld_approve_cleanup(uuid, uuid, int)', 'ld_run_cleanup(uuid, int)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', t);
  end loop;
end $$;
