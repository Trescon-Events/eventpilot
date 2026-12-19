-- Email Senders: admin-editable thresholds (one row per setting). Safe to re-run.
create table if not exists email_settings (
  key text primary key,
  value numeric not null,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
alter table email_settings enable row level security;
