-- Email Senders Phase 2/3 foundation (2026-12-18): change requests with approval. Idempotent.
-- Rule enforced in the database as well as the app: whoever proposes a change can never approve it.
-- Execution is manual-first: after approval an admin makes the change (DNS host or Microsoft admin centre), marks it done, and the app re-checks it.

create table if not exists email_change_requests (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('dns_record','microsoft_setting','other')),
  domain_id uuid references email_domains(id) on delete set null,
  title text not null,
  details jsonb not null default '{}'::jsonb,   -- dns_record: {type,name,value}; others: {text}
  reason text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected','done','cancelled')),
  proposed_by uuid not null references staff_members(id) on delete restrict,
  proposed_at timestamptz not null default now(),
  decided_by uuid references staff_members(id) on delete restrict,
  decided_at timestamptz,
  decision_note text,
  done_by uuid references staff_members(id) on delete restrict,
  done_at timestamptz,
  done_note text,
  verified boolean,                              -- result of the automatic re-check after "done" (dns_record only)
  verified_at timestamptz,
  constraint email_change_no_self_approval check (decided_by is null or decided_by <> proposed_by)
);
create index if not exists email_change_requests_status_idx on email_change_requests (status, proposed_at desc);
alter table email_change_requests enable row level security;
