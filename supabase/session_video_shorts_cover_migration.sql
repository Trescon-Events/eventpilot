-- Short clips: editable cover text (1 Dec 2026). The cover's frame is kept; a text change only redraws the text (short_jobs kind 'cover').
alter table session_video_shorts add column if not exists cover_title text;      -- null = the clip title
alter table session_video_shorts add column if not exists cover_keyword text;    -- null = the plan's keyword
alter table short_jobs drop constraint if exists short_jobs_kind_check;
alter table short_jobs add constraint short_jobs_kind_check check (kind in ('render', 'export', 'cover'));
