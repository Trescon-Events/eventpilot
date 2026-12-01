-- Short clips from session videos (1 Dec 2026): Opus-style shorts, made on the video worker.
-- 1. Word-level timing for the transcript (speech-to-text pass), used for exact captions and cut points.
alter table session_video_transcripts add column if not exists words jsonb;
alter table session_video_transcripts add column if not exists words_model text;

-- 2. The Shorts template (Admin Console → Creative Templates → Shorts), per event.
alter table event_thumbnail_settings add column if not exists shorts_config jsonb;

-- 3. The plan job ("find the clips") per video.
alter table session_videos add column if not exists shorts_status text;      -- null | queued | planning | ready | failed
alter table session_videos add column if not exists shorts_error text;
alter table video_jobs drop constraint if exists video_jobs_kind_check;
alter table video_jobs add constraint video_jobs_kind_check
  check (kind in ('drive_import', 'ingest', 'transcribe', 'identify', 'text_pack', 'render_preview', 'render', 'cue_scan', 'youtube_upload', 'enhance_prep', 'shorts_plan'));

-- 4. One row per short.
create table if not exists session_video_shorts (
  id uuid primary key default gen_random_uuid(),
  session_video_id uuid not null references session_videos(id) on delete cascade,
  event_id uuid not null,
  rank int not null default 0,
  title text not null,
  summary text,
  why text,
  score numeric,
  start_s numeric,                         -- where it starts in the session (chronological sort)
  speaker_id uuid,
  plan jsonb not null,                     -- the render recipe (ShortPlan)
  captions jsonb not null default '[]',    -- CapLine[] on the short's own timeline; producers edit these
  captions_rev int not null default 1,     -- bumps on every caption edit; an HD export records the rev it burned
  edited boolean not null default false,
  feedback text check (feedback in ('like', 'dislike')),
  status text not null default 'queued' check (status in ('queued', 'rendering', 'ready', 'failed')),
  error text,
  files jsonb not null default '{}',       -- storage keys: master_*, preview_*, cover_*, hd_* (+ hd_rev_*)
  duration_s numeric,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_shorts_video on session_video_shorts(session_video_id, rank);
alter table session_video_shorts enable row level security;   -- service role only (the app's API checks access)

-- 5. The shorts' own work queue: one full render per short, and quick HD exports (captions burned onto the stored master). Spread over every
--    worker replica, so a session's shorts render side by side.
create table if not exists short_jobs (
  id uuid primary key default gen_random_uuid(),
  short_id uuid not null references session_video_shorts(id) on delete cascade,
  kind text not null check (kind in ('render', 'export')),
  format text check (format in ('9x16', '16x9')),
  rev int,                                 -- export: the captions_rev it burns
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  attempts int not null default 0,
  error text,
  log jsonb,
  heartbeat_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists uq_short_jobs_one_queued on short_jobs(short_id, kind, coalesce(format, '')) where status = 'queued';
create index if not exists idx_short_jobs_status on short_jobs(status, created_at);
alter table short_jobs enable row level security;
