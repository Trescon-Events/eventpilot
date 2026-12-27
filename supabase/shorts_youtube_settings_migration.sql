-- Per-event YouTube settings applied automatically to Shorts after HubSpot publishes them (playlist, tags, category, language,
-- audience, license, embedding, first comment). One JSON object so adding a setting never needs another migration.
ALTER TABLE event_youtube_channel ADD COLUMN IF NOT EXISTS shorts_settings JSONB;

-- Bookkeeping on each publication: which YouTube video it became, and whether the settings were applied.
ALTER TABLE short_publications ADD COLUMN IF NOT EXISTS yt_video_id TEXT;
ALTER TABLE short_publications ADD COLUMN IF NOT EXISTS yt_settings_applied_at TIMESTAMPTZ;
ALTER TABLE short_publications ADD COLUMN IF NOT EXISTS yt_settings_note TEXT;
