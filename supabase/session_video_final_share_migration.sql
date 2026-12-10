-- A private share link for the FINAL video (10 Dec 2026), separate from the preview link (session_video_preview_share_migration.sql):
-- the preview link goes to the team and always shows the low-res preview; this one shows the 1080p final. Same 14-day rule.
alter table session_videos add column if not exists final_share_token text;
alter table session_videos add column if not exists final_share_expires_at timestamptz;
create unique index if not exists session_videos_final_share_token_idx on session_videos (final_share_token) where final_share_token is not null;
