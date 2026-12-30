-- Booth artwork (2026-12-30, Madhu): exhibitors send their booth artwork through a private link per booth; replaces the old WordPress
-- upload forms embedded on dubaifintechsummit.com. Files sit in the private session-videos R2 bucket under booth-artwork/<event>/<booth>/.
-- status: waiting (link created) | submitted (with Trescon) | changes (Trescon asked for changes, uploads open again) | approved
-- Additive only.
BEGIN;

CREATE TABLE IF NOT EXISTS booth_artwork_settings (
  event_id        UUID PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  deadline        DATE,
  guide_1x2_url   TEXT,
  guide_2x2_url   TEXT,
  guide_3x3_url   TEXT,
  floor_plan_url  TEXT,
  updated_by      UUID REFERENCES staff_members(id) ON DELETE SET NULL,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS booth_artwork (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id        UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  company_name    TEXT NOT NULL,
  booth_type      TEXT NOT NULL CHECK (booth_type IN ('1x2', '2x2', '3x3')),
  booth_number    TEXT,
  is_corner       BOOLEAN NOT NULL DEFAULT false,
  token           TEXT NOT NULL UNIQUE,
  link_off        BOOLEAN NOT NULL DEFAULT false,
  status          TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'submitted', 'changes', 'approved')),
  first_name      TEXT,
  last_name       TEXT,
  email           TEXT,
  mobile          TEXT,
  terms_accepted_at TIMESTAMPTZ,
  submitted_at    TIMESTAMPTZ,
  team_note       TEXT,
  reviewed_by     UUID REFERENCES staff_members(id) ON DELETE SET NULL,
  reviewed_at     TIMESTAMPTZ,
  created_by      UUID REFERENCES staff_members(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_booth_artwork_event ON booth_artwork(event_id, company_name);

CREATE TABLE IF NOT EXISTS booth_artwork_files (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booth_id    UUID NOT NULL REFERENCES booth_artwork(id) ON DELETE CASCADE,
  slot        TEXT NOT NULL,
  file_name   TEXT NOT NULL,
  size_bytes  BIGINT NOT NULL,
  path        TEXT NOT NULL,
  upload_id   TEXT,                       -- set while the browser is still sending the file
  ready_at    TIMESTAMPTZ,                -- set once the whole file has arrived and been checked
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_booth_artwork_files_booth ON booth_artwork_files(booth_id, slot);

-- Server-side access only (service role); no public policies.
ALTER TABLE booth_artwork_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE booth_artwork ENABLE ROW LEVEL SECURITY;
ALTER TABLE booth_artwork_files ENABLE ROW LEVEL SECURITY;

COMMIT;
