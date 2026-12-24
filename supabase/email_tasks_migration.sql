-- Email Senders: guided tasks. Anything only a person can do becomes a task with numbered steps; EventPilot creates it, tracks each step (who, when),
-- and closes it by itself when it can verify the result. Steps live in code (task-kinds.ts); this table stores progress. Safe to re-run.
create table if not exists email_tasks (
  id uuid primary key default gen_random_uuid(),
  kind text not null,                                   -- dkim_signing | classify_domain | renew_domain | mailivery_weekly
  dedupe_key text not null unique,                      -- one open task per thing, e.g. renew_domain:<domain_id>:2027
  domain_id uuid references email_domains(id) on delete cascade,
  title text not null,
  summary text,
  steps jsonb not null,                                 -- [{title, detail, link?}] snapshot at creation
  progress jsonb not null default '{}'::jsonb,          -- {"0": {"by": "Name", "at": "iso"}}
  status text not null default 'open' check (status in ('open','done','dismissed')),
  due_at timestamptz,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  completed_by text,                                    -- a person's name, or 'EventPilot (verified)'
  note text
);
create index if not exists email_tasks_open_idx on email_tasks (status, due_at);
alter table email_tasks enable row level security;
