-- Publishing approved short clips (Dec 2026): one row per clip and channel (Instagram / LinkedIn / X via Postiz, YouTube via the event's own channel).
create table if not exists short_publications (
  id uuid primary key default gen_random_uuid(),
  short_id uuid not null references session_video_shorts(id) on delete cascade,
  event_id uuid not null,
  channel_kind text not null check (channel_kind in ('postiz', 'youtube')),
  channel_id text not null,                 -- Postiz integration id, or the youtube_connections id
  platform text not null,                   -- 'instagram-standalone' | 'linkedin-page' | 'x' | 'youtube' ...
  channel_name text,
  format text not null default '9x16',
  caption text not null default '',         -- the post text (YouTube: the description)
  title text,                               -- YouTube only
  status text not null default 'preparing' check (status in ('preparing', 'queued', 'scheduled', 'published', 'failed', 'cancelled')),
  scheduled_for timestamptz,
  captions_rev int,
  postiz_post_id text,
  youtube_video_id text,
  url text,
  error text,
  created_by_name text,
  last_checked_at timestamptz,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_short_publications_short on short_publications(short_id, created_at);
create index if not exists idx_short_publications_open on short_publications(status) where status in ('preparing', 'queued', 'scheduled');
alter table short_publications enable row level security;  -- service role only

alter table short_jobs add column if not exists publication_id uuid;
alter table short_jobs drop constraint if exists short_jobs_kind_check;
alter table short_jobs add constraint short_jobs_kind_check check (kind in ('render', 'export', 'cover', 'publish'));
