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
  unsure     boolean not null default false,      -- may be two people: "tick all" passes these by
  result     text check (result in ('removed', 'merged', 'skipped')),
  unique (cleanup_id, contact_id)
);
create index if not exists idx_ld_cleanup_items on ld_cleanup_items (cleanup_id, kind, id);
create index if not exists idx_ld_cleanup_items_contact on ld_cleanup_items (contact_id);
create index if not exists idx_ld_cleanup_items_keep on ld_cleanup_items (keep_id);
create index if not exists idx_ld_lookups_contact on ld_lookups (contact_id);
create index if not exists idx_ld_job_items_contact on ld_job_items (contact_id);
create index if not exists idx_ld_credit_call on ld_credit_log (call_key);
create index if not exists idx_ld_contacts_apollo on ld_contacts (apollo_person_id) where apollo_person_id is not null;

-- The same as nameKey in normalize.ts: no accents, lower case, single spaces.
create or replace function ld_name_key(p text) returns text language sql immutable as $$
  select btrim(regexp_replace(lower(regexp_replace(normalize(coalesce(p, ''), NFKD), '[\u0300-\u036f]', '', 'g')), '[^[:alnum:]]+', ' ', 'g'))
$$;

-- Contacts we hold for people on an open request who have not been worked on yet, so the row does not name its contact: by link, Apollo id, email or name.
-- The name is compared for everyone, because an encoded or Sales Navigator link does not lead to the record. Keeping a namesake costs nothing.
create or replace function ld_waited_for() returns table (contact_id uuid) language sql stable as $$
  with o as materialized (
    select x.key, x.input->>'apolloId' as ap, lower(x.input->>'email') as em, lower(x.input->'fix'->>'email') as em2,
      lower(substring(x.input->'fix'->>'linkedinUrl' from '/in/([^/?#]+)')) as li2,
      ld_name_key(concat_ws(' ', x.input->>'firstName', x.input->>'lastName')) as nm,
      ld_name_key(concat_ws(' ', coalesce(x.input->'fix'->>'firstName', x.input->>'firstName'), coalesce(x.input->'fix'->>'lastName', x.input->>'lastName'))) as nm2 from ld_request_people x join ld_requests r on r.id = x.request_id
    where x.contact_id is null and r.stage <> 'delivered' and r.side is distinct from 'cancelled' and x.status not in ('excluded', 'dropped', 'duplicate'))
  select c.id from o join ld_contacts c on c.linkedin_key = substr(o.key, 4) where o.key like 'li:%'
  union select c.id from o join ld_contacts c on c.linkedin_key = o.li2
  union select c.id from o join ld_contacts c on c.apollo_person_id = o.ap
  union select c.id from o join ld_contacts c on c.name_key = o.nm where position(' ' in o.nm) > 0
  union select c.id from o join ld_contacts c on c.name_key = o.nm2 where position(' ' in o.nm2) > 0
  union select e.contact_id from o join ld_emails e on e.email in (o.em, o.em2)
  union select c.id from o join ld_contacts c on c.name_key = split_part(substr(o.key, 4), '|', 1) where o.key like 'nm:%'
$$;

-- When each contact was last used: enriched, looked up, paid for, or on a request. "Busy" ones are on a request that is still open and are never proposed.
create or replace function ld_last_use(p_ids uuid[] default null) returns table (contact_id uuid, at timestamptz, busy boolean) language sql stable as $$
  select c.id, greatest(c.last_used_at, l.at, p.at, g.at), coalesce(p.busy, false)
  from ld_contacts c
  left join (select x.contact_id, max(x.created_at) as at from ld_lookups x where x.contact_id is not null and (p_ids is null or x.contact_id = any(p_ids)) group by 1) l on l.contact_id = c.id
  left join (select x.contact_id, max(greatest(x.created_at, x.tried_at, x.sent_at, r.delivered_at)) as at, bool_or(r.stage <> 'delivered' and r.side is distinct from 'cancelled') as busy
             from ld_request_people x join ld_requests r on r.id = x.request_id where x.contact_id is not null and (p_ids is null or x.contact_id = any(p_ids)) group by 1) p on p.contact_id = c.id
  left join (select x.contact_id, max(x.created_at) as at from ld_credit_log x where x.contact_id is not null and (p_ids is null or x.contact_id = any(p_ids)) group by 1) g on g.contact_id = c.id
  where p_ids is null or c.id = any(p_ids)
$$;

-- Makes this month's proposal. Returns its id, or null when the month already has one.
create or replace function ld_propose_cleanup(p_month text) returns uuid language plpgsql as $$
declare v uuid;
begin
  insert into ld_cleanups (month) values (p_month) on conflict (month) do nothing returning id into v;
  if v is null then return null; end if;
  -- An earlier proposal nobody decided on is out of date now.
  with gone as (update ld_cleanups set status = 'expired', finished_at = now() where status = 'proposed' and id <> v returning id)
  delete from ld_cleanup_items i using gone where i.cleanup_id = gone.id;

  create temp table t_use on commit drop as select u.contact_id, u.at, u.busy or w.contact_id is not null as busy from ld_last_use() u left join ld_waited_for() w on w.contact_id = u.contact_id;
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

  -- "Safe in HubSpot" needs proof: it was sent from here, and nothing was found or checked since. Seeing someone in HubSpot is not enough.
  -- Phone numbers are expensive. A record that holds one is only suggested, except after 12 months.
  insert into ld_cleanup_items (cleanup_id, kind, contact_id, why, tick)
  select v, x.kind, x.id, 'Last used ' || to_char(x.at, 'DD Mon YYYY') || case when x.phone then '. Holds a phone number' else '' end, x.kind = 'old' or not x.phone from (
    select c.id, u.at, p.contact_id is not null as phone,
      case when u.at < now() - interval '12 months' then 'old'
           when u.at < now() - interval '90 days' and s.at is not null and s.at >= greatest(c.enriched_at, m.at, p.at) then 'in_hubspot'
           when u.at < now() - interval '90 days' and m.usable is not true then 'incomplete' end as kind
    from ld_contacts c join t_use u on u.contact_id = c.id and not u.busy
    left join (select contact_id, max(greatest(created_at, checked_at)) as at, bool_or(status <> 'invalid') as usable from ld_emails group by 1) m on m.contact_id = c.id
    left join (select contact_id, max(created_at) as at from ld_phones group by 1) p on p.contact_id = c.id
    left join (select contact_id, max(sent_at) as at from ld_request_people where sent_at is not null group by 1) s on s.contact_id = c.id
  ) x where x.kind is not null and not exists (select 1 from ld_cleanup_items i where i.cleanup_id = v and i.contact_id = x.id) and not exists (select 1 from ld_cleanup_items i where i.cleanup_id = v and i.keep_id = x.id);

  -- The same name at the same company, or the same address with two LinkedIn profiles, may be two people. Only suggested, and never ticked by the app.
  insert into ld_cleanup_items (cleanup_id, kind, contact_id, keep_id, why, tick, unsure)
    select distinct on (contact_id) v, 'duplicate', contact_id, keep_id, case when same_email then 'Same name and email, but two LinkedIn profiles' else 'Same name and company' end, false, true
    from t_pair p where (same_email or same_company) and not exists (select 1 from ld_cleanup_items i where i.cleanup_id = v and i.contact_id = p.contact_id) and not exists (select 1 from ld_cleanup_items i where i.cleanup_id = v and i.contact_id = p.keep_id)
    order by contact_id, same_email desc, r;
  delete from ld_cleanup_items i where i.cleanup_id = v and i.unsure and exists (select 1 from ld_cleanup_items k where k.cleanup_id = v and k.keep_id = i.contact_id);
  drop table t_use; drop table t_rank; drop table t_pair;
  return v;
end $$;

-- "phones": ticked records that would take a phone number with them. Joining two records keeps the numbers.
drop function if exists ld_cleanup_counts(uuid);
create or replace function ld_cleanup_counts(p_id uuid) returns table (kind text, total bigint, ticked bigint, phones bigint, removed bigint, merged bigint, skipped bigint) language sql stable as $$
  select kind, count(*), count(*) filter (where tick), count(*) filter (where tick and kind <> 'duplicate' and exists (select 1 from ld_phones f where f.contact_id = i.contact_id)), count(*) filter (where result = 'removed'), count(*) filter (where result = 'merged'), count(*) filter (where result = 'skipped') from ld_cleanup_items i where cleanup_id = p_id group by 1
$$;

-- Ticks or unticks some people, or a whole kind. Only while the proposal is open. Ticking a whole kind passes by the unsure ones, and those holding a
-- phone number unless they were not used for 12 months: they are ticked one by one.
create or replace function ld_tick_cleanup(p_id uuid, p_kind text, p_items bigint[], p_on boolean) returns boolean language plpgsql as $$
begin
  perform 1 from ld_cleanups where id = p_id and status = 'proposed' for update;
  if not found then return false; end if;
  update ld_cleanup_items i set tick = p_on where cleanup_id = p_id and (case when p_items is null then kind = p_kind
    and not (p_on and (unsure or kind in ('in_hubspot', 'incomplete') and exists (select 1 from ld_phones f where f.contact_id = i.contact_id))) else id = any(p_items) end);
  return true;
end $$;

-- A short mark of exactly who is ticked. It changes whenever anyone is ticked or unticked.
create or replace function ld_cleanup_mark(p_id uuid) returns text language sql stable as $$
  select md5(coalesce(string_agg(id::text, ',' order by id), '')) from ld_cleanup_items where cleanup_id = p_id and tick
$$;

-- Approves exactly the people the approver was looking at, and returns how many. Null: someone else changed or decided it in between.
create or replace function ld_approve_cleanup(p_id uuid, p_staff uuid, p_mark text) returns int language plpgsql as $$
declare n int;
begin
  perform 1 from ld_cleanups where id = p_id and status = 'proposed' for update;
  if not found or ld_cleanup_mark(p_id) is distinct from p_mark then return null; end if;
  select count(*) into n from ld_cleanup_items where cleanup_id = p_id and tick;
  if n = 0 then return null; end if;
  update ld_cleanups set status = 'approved', decided_by = p_staff, decided_at = now() where id = p_id;
  return n;
end $$;

-- Does a part of an APPROVED clean-up and returns how many it handled. Anyone used since the proposal is left alone.
create or replace function ld_run_cleanup(p_id uuid, p_limit int) returns int language plpgsql as $$
declare v_made timestamptz; n int := 0; i record; u record; b ld_contacts; k ld_contacts; v_wait uuid[]; v_keys text[]; v_newer boolean; v_moved boolean;
begin
  select created_at into v_made from ld_cleanups where id = p_id and status = 'approved' for update;
  if not found then return 0; end if;
  v_wait := array(select contact_id from ld_waited_for());
  for i in select * from ld_cleanup_items where cleanup_id = p_id and tick and result is null order by id limit p_limit loop
    n := n + 1;
    begin   -- one record that cannot be handled is left alone, and does not hold up the others
    perform 1 from ld_contacts where id = i.contact_id for update;
    if not found then update ld_cleanup_items set result = 'skipped' where id = i.id; continue; end if;
    select * into u from ld_last_use(array[i.contact_id]);
    if u.busy or u.at > v_made or i.contact_id = any(v_wait) then update ld_cleanup_items set result = 'skipped' where id = i.id; continue; end if;
    if i.kind = 'duplicate' then
      select * into k from ld_contacts where id = i.keep_id for update;
      if not found then update ld_cleanup_items set result = 'skipped' where id = i.id; continue; end if;
      select * into b from ld_contacts where id = i.contact_id;
      -- A job is taken whole, from the record that was confirmed last.
      v_newer := coalesce(b.enriched_at, '-infinity') > coalesce(k.enriched_at, '-infinity') and b.job_title is not null and b.company_id is not null;
      v_moved := k.company_id is not null and b.company_id is not null and k.company_id <> b.company_id;
      if v_moved and v_newer then update ld_emails set former = true where contact_id = k.id; end if;
      -- An address on both keeps the check that finished last. An unfinished check never replaces a finished one.
      insert into ld_emails (contact_id, email, status, source, checked_at, checks, former, created_at)
        select k.id, email, status, source, checked_at, checks, former or (v_moved and not v_newer), created_at from ld_emails where contact_id = b.id
        on conflict (contact_id, email) do update set status = excluded.status, source = excluded.source, checked_at = excluded.checked_at, checks = greatest(ld_emails.checks, excluded.checks), former = ld_emails.former and excluded.former
        where excluded.status <> 'unknown' and (ld_emails.status = 'unknown' or coalesce(excluded.checked_at, '-infinity') > coalesce(ld_emails.checked_at, '-infinity'));
      -- Whether a shared address belongs to an earlier job follows the record whose job is kept, whichever check finished last.
      update ld_emails e set former = case when v_moved and v_newer then y.former else e.former and y.former end from ld_emails y where e.contact_id = k.id and e.former and y.contact_id = b.id and y.email = e.email and not (v_moved and not v_newer);
      insert into ld_phones (contact_id, phone, kind, do_not_call, source, checked_at, created_at) select k.id, phone, kind, do_not_call, source, checked_at, created_at from ld_phones where contact_id = b.id on conflict (contact_id, phone) do update set do_not_call = ld_phones.do_not_call or excluded.do_not_call;
      update ld_request_people set contact_id = k.id where contact_id = b.id;
      update ld_lookups set contact_id = k.id where contact_id = b.id;
      update ld_job_items set contact_id = k.id where contact_id = b.id;
      update ld_credit_log set contact_id = k.id where contact_id = b.id;
      update ld_contacts set linkedin_key = null where id = b.id;   -- the link is unique, and may move to the record that stays
      update ld_contacts set linkedin_url = case when k.linkedin_key is null then coalesce(b.linkedin_url, k.linkedin_url) else k.linkedin_url end, linkedin_key = coalesce(k.linkedin_key, b.linkedin_key),
        company_id = case when v_newer then b.company_id else coalesce(k.company_id, b.company_id) end,
        job_title = case when v_newer then b.job_title when v_moved then k.job_title else coalesce(k.job_title, b.job_title) end,
        seniority = case when v_newer then coalesce(b.seniority, case when not v_moved then k.seniority end) when v_moved then k.seniority else coalesce(k.seniority, b.seniority) end,
        enriched_at = case when v_newer then b.enriched_at else coalesce(k.enriched_at, b.enriched_at) end,
        country = coalesce(k.country, b.country), city = coalesce(k.city, b.city), apollo_person_id = coalesce(k.apollo_person_id, b.apollo_person_id), hubspot_id = coalesce(k.hubspot_id, b.hubspot_id),
        tags = array(select distinct unnest(k.tags || b.tags)), extra = case when v_newer then k.extra || b.extra else b.extra || k.extra end, last_used_at = greatest(k.last_used_at, b.last_used_at), updated_at = now() where id = k.id;
    else
      -- The credit log keeps who, when and how much. The personal details in the old answers go with the contact.
      -- Calls from before the person was saved are found by what was asked.
      v_keys := array(select p || ':' || o || ':' || w from ld_contacts c, unnest(array['apollo', 'lusha']) p, unnest(array['email', 'phone']) o, unnest(array['li:' || c.linkedin_key, 'ap:' || c.apollo_person_id]) w where c.id = i.contact_id and w is not null)
        || array(select p || ':verify:' || e.email from ld_emails e, unnest(array['millionverifier', 'zerobounce']) p where e.contact_id = i.contact_id and not exists (select 1 from ld_emails z where z.email = e.email and z.contact_id <> i.contact_id));
      update ld_credit_log set response = null, superseded = true where contact_id = i.contact_id and status <> 'pending';
      update ld_credit_log set response = null, superseded = true where call_key = any(v_keys) and status <> 'pending';
    end if;
    delete from ld_contacts where id = i.contact_id;
    update ld_cleanup_items set result = case when i.kind = 'duplicate' then 'merged' else 'removed' end where id = i.id;
    exception when integrity_constraint_violation or data_exception then
      raise warning 'clean-up item % was left alone: %', i.id, sqlerrm;
      update ld_cleanup_items set result = 'skipped' where id = i.id;
    end;
  end loop;
  if n = 0 then update ld_cleanups set status = 'done', finished_at = now() where id = p_id; end if;
  return n;
end $$;

do $$ declare t text; begin
  foreach t in array array['ld_cleanups', 'ld_cleanup_items'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on table %I from anon, authenticated', t);
  end loop;
  foreach t in array array['ld_name_key(text)', 'ld_waited_for()', 'ld_cleanup_mark(uuid)', 'ld_last_use(uuid[])', 'ld_propose_cleanup(text)', 'ld_cleanup_counts(uuid)', 'ld_tick_cleanup(uuid, text, bigint[], boolean)', 'ld_approve_cleanup(uuid, uuid, text)', 'ld_run_cleanup(uuid, int)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', t);
    execute format('grant execute on function %s to service_role', t);
  end loop;
end $$;
-- Called through the web interface, whose usual limit of a few seconds is too short for a large proposal.
alter function ld_propose_cleanup(text) set statement_timeout = '120s';
alter function ld_run_cleanup(uuid, int) set statement_timeout = '60s';
