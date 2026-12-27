-- Credential expiry (2026-12-27): when each token/secret expires, and which reminders have been sent. Super Admin only (service role; no policies).
create table if not exists credential_expiry (
  credential_id text primary key,
  expires_on date,
  source text not null default 'manual',          -- 'manual' (typed by the Super Admin) | 'auto' (read from the platform)
  checked_at timestamptz,
  note text,
  reminded_15_for date,                           -- the expiry date a 15-day reminder was last sent for
  reminded_3_for date,
  reminded_expired_for date,
  updated_at timestamptz not null default now()
);
alter table credential_expiry enable row level security;
