-- Short clips: shortlist + approval (1 Dec 2026). Same two rounds as the full session videos (internal: everyone must submit; client: the first
-- submission settles it; either can be marked Not required), but a reviewer answers EACH clip (approve / approve with comments / request
-- changes / reject) and submits once for the batch. An answer counts only for the version of the clip it was given for (fingerprint).
alter table session_video_shorts add column if not exists shortlisted boolean not null default false;
alter table session_videos add column if not exists shorts_internal_exempt_at timestamptz;
alter table session_videos add column if not exists shorts_internal_exempt_by_name text;
alter table session_videos add column if not exists shorts_client_exempt_at timestamptz;
alter table session_videos add column if not exists shorts_client_exempt_by_name text;

create table if not exists short_approval_rounds (
  id uuid primary key default gen_random_uuid(),
  session_video_id uuid not null references session_videos(id) on delete cascade,
  layer text not null check (layer in ('internal', 'client')),
  status text not null default 'pending' check (status in ('pending', 'completed', 'withdrawn')),
  message text,
  sent_by uuid, sent_by_name text, sent_by_email text,
  sent_at timestamptz not null default now(),
  resolved_at timestamptz, resolved_by_name text
);
create unique index if not exists uq_short_rounds_one_pending on short_approval_rounds(session_video_id, layer) where status = 'pending';
alter table short_approval_rounds enable row level security;

create table if not exists short_approval_items (
  round_id uuid not null references short_approval_rounds(id) on delete cascade,
  short_id uuid not null references session_video_shorts(id) on delete cascade,
  fingerprint text not null,
  outcome text check (outcome in ('approved', 'approved_with_comments', 'changes_requested', 'rejected')),
  primary key (round_id, short_id)
);
alter table short_approval_items enable row level security;

create table if not exists short_approval_recipients (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references short_approval_rounds(id) on delete cascade,
  staff_id uuid, name text not null, email text not null,
  token text not null unique, token_expires_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending', 'submitted')),
  submitted_at timestamptz, last_opened_at timestamptz, notified_at timestamptz
);
create index if not exists idx_short_recipients_round on short_approval_recipients(round_id);
alter table short_approval_recipients enable row level security;

create table if not exists short_approval_answers (
  recipient_id uuid not null references short_approval_recipients(id) on delete cascade,
  short_id uuid not null references session_video_shorts(id) on delete cascade,
  decision text not null check (decision in ('approved', 'approved_with_comments', 'changes_requested', 'rejected')),
  comment text,
  answered_at timestamptz not null default now(),
  primary key (recipient_id, short_id)
);
alter table short_approval_answers enable row level security;
