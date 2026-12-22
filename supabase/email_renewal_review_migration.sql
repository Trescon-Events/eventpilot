-- Email Senders: monthly domain renewal review (keep / discard decisions by reviewers, outcome by admins). Safe to re-run.
create table if not exists email_renewal_reviewers (
  staff_id uuid primary key,
  added_by uuid,
  added_at timestamptz not null default now()
);
create table if not exists email_renewal_cycles (
  id uuid primary key default gen_random_uuid(),
  cycle_month date not null unique,            -- first day of the month whose expiring domains are reviewed
  domain_ids uuid[] not null,
  reviewer_ids uuid[] not null,                -- snapshot of the reviewers when the round opened
  opened_at timestamptz not null default now(),
  due_at timestamptz not null,
  reminded_3 boolean not null default false,
  reminded_7 boolean not null default false,
  final_sent_at timestamptz,
  final_incomplete boolean not null default false
);
create table if not exists email_renewal_decisions (
  cycle_id uuid not null references email_renewal_cycles(id) on delete cascade,
  domain_id uuid not null,
  staff_id uuid not null,
  decision text not null check (decision in ('keep','discard')),
  comment text,
  decided_at timestamptz not null default now(),
  primary key (cycle_id, domain_id, staff_id)
);
create table if not exists email_renewal_submissions (
  cycle_id uuid not null references email_renewal_cycles(id) on delete cascade,
  staff_id uuid not null,
  submitted_at timestamptz not null default now(),
  primary key (cycle_id, staff_id)
);
create table if not exists email_renewal_outcomes (
  cycle_id uuid not null references email_renewal_cycles(id) on delete cascade,
  domain_id uuid not null,
  outcome text not null check (outcome in ('renewed','lapse')),
  note text,
  done_by uuid,
  done_at timestamptz not null default now(),
  primary key (cycle_id, domain_id)
);
alter table email_renewal_reviewers enable row level security;
alter table email_renewal_cycles enable row level security;
alter table email_renewal_decisions enable row level security;
alter table email_renewal_submissions enable row level security;
alter table email_renewal_outcomes enable row level security;
