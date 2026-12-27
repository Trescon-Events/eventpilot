-- Signals module (2026-12-27): reads vendor notice emails from the shared digital@ mailbox, files each as a "signal", and routes it by playbook.
-- Stores TYPE + extracted facts only, never the email text. Idempotent; run once in the Supabase SQL editor (not run automatically).

create table if not exists signal_sections (
  key               text primary key,
  label             text not null,
  owner_staff_id    uuid references staff_members(id) on delete set null,   -- the ONE accountable person: alerts go to them
  backup_staff_id   uuid references staff_members(id) on delete set null,   -- reminded after 3 days of silence
  updated_at        timestamptz not null default now()
);
insert into signal_sections (key, label) values
  ('search',  'Search & indexing'),
  ('ads',     'Ads & tracking'),
  ('cloud',   'Cloud & billing'),
  ('code',    'Code & hosting'),
  ('email',   'Email & CRM'),
  ('domains', 'Domains & security')
on conflict (key) do nothing;

create table if not exists signal_items (
  id                uuid primary key default gen_random_uuid(),
  message_id        text unique,                       -- Graph message id: the same email is never filed twice
  mailbox           text not null,
  section           text not null references signal_sections(key),
  source            text not null,                     -- google_search_console, google_cloud, cloudflare, github, hubspot, ...
  kind              text not null,                     -- see app/lib/signals/types.ts
  level             int  not null check (level between 0 and 3),
  status            text not null default 'open' check (status in ('done_auto','needs_human','acknowledged','resolved','snoozed','ignored')),
  title             text not null,
  summary           text,
  facts             jsonb not null default '{}'::jsonb,  -- extracted facts only (site, counts, deadline, message code)
  site_domain       text,
  event_id          uuid references events(id) on delete set null,
  links             jsonb not null default '[]'::jsonb,  -- [{label,url}]
  steps             jsonb not null default '[]'::jsonb,  -- [{title,detail,link?}] for needs_human
  handled           jsonb not null default '[]'::jsonb,  -- what the system did automatically [{at,action,result}]
  assignee_staff_id uuid references staff_members(id) on delete set null,
  deadline          date,
  received_at       timestamptz not null,
  alerted_at        timestamptz,
  reminded_at       timestamptz,
  escalated_at      timestamptz,
  acknowledged_at   timestamptz,
  resolved_at       timestamptz,
  snoozed_until     timestamptz,
  created_at        timestamptz not null default now()
);
create index if not exists signal_items_section_status on signal_items (section, status, received_at desc);
create index if not exists signal_items_open on signal_items (status) where status in ('needs_human','acknowledged','snoozed');

create table if not exists signal_actions (               -- audit log of everything the system did
  id         uuid primary key default gen_random_uuid(),
  item_id    uuid references signal_items(id) on delete cascade,
  action     text not null,
  ok         boolean not null,
  detail     text,
  at         timestamptz not null default now()
);
create index if not exists signal_actions_item on signal_actions (item_id, at desc);

create table if not exists signal_mailbox_state (
  mailbox          text primary key,
  last_received_at timestamptz,
  last_scan_at     timestamptz,
  last_error       text,
  messages_seen    int not null default 0,
  kind_of_mailbox  text                                   -- from the connection test: user_mailbox | m365_group | distribution_list | unknown
);

create table if not exists signal_playbook_flags (         -- per-playbook on/off switch; absent row = default for that playbook
  kind     text primary key,
  enabled  boolean not null,
  updated_at timestamptz not null default now()
);

alter table signal_sections enable row level security;
alter table signal_items enable row level security;
alter table signal_actions enable row level security;
alter table signal_mailbox_state enable row level security;
alter table signal_playbook_flags enable row level security;
-- no policies: only the service role (server code) reads or writes these tables.

-- Domains the system may act on (re-checks and automatic changes). Sites in the Site Registry count too. Edited on Signals > Settings.
create table if not exists signal_managed_domains (
  domain     text primary key,
  note       text,
  added_at   timestamptz not null default now()
);
insert into signal_managed_domains (domain, note) values
  ('aiinfranext.com', 'AI InfraNext series + editions'),
  ('worldaishow.com', 'World AI Show'),
  ('dubaifintechsummit.com', 'Dubai FinTech Summit')
on conflict (domain) do nothing;
alter table signal_managed_domains enable row level security;

-- Every change the system made to an outside service, with what it replaced, so a person can undo it with one click.
create table if not exists signal_changes (
  id          uuid primary key default gen_random_uuid(),
  item_id     uuid references signal_items(id) on delete set null,
  kind        text not null,                       -- cf_www_redirect
  domain      text not null,
  detail      text,
  undo_info   jsonb not null default '{}'::jsonb,  -- e.g. {zone_id, account, rule_id}; never a secret
  applied_at  timestamptz not null default now(),
  verified_ok boolean,
  reverted_at timestamptz,
  reverted_why text
);
create index if not exists signal_changes_recent on signal_changes (applied_at desc);
alter table signal_changes enable row level security;
