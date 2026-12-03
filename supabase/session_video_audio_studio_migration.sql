-- "Studio" audio clean-up in the first pass (3 Dec 2026): the session's sound can be cleaned by an external speech-enhancement service (Audo)
-- instead of the built-in ffmpeg filters. audio_cleanup = the producer's choice for THIS video ('standard' | 'studio'); null = follow the worker's
-- default (SESSION_VIDEO_AUDIO, 'standard' until switched on). audio_cleanup_report = what the last first-pass actually did (mode used, cost,
-- whether it fell back to the standard chain and why). audio_prep = the audio-only re-run (new sound, same picture) that follows a change.
alter table session_videos add column if not exists audio_cleanup text check (audio_cleanup in ('standard', 'studio'));
alter table session_videos add column if not exists audio_cleanup_report jsonb;
alter table video_jobs drop constraint if exists video_jobs_kind_check;
alter table video_jobs add constraint video_jobs_kind_check
  check (kind in ('drive_import', 'ingest', 'transcribe', 'identify', 'text_pack', 'render_preview', 'render', 'cue_scan', 'youtube_upload', 'enhance_prep', 'shorts_plan', 'audio_prep'));
