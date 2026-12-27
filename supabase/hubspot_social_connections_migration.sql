-- HubSpot Social publishing (replaces Postiz). One row = one EventPilot staff member's HubSpot sign-in (MCP connector, OAuth 2.1).
-- HubSpot posts AS the person who authorised, so every poster (marketing manager / producer) connects once.
-- Tokens are AES-256-GCM encrypted (app/lib/security/token-crypto.ts); never stored in plaintext.
CREATE TABLE IF NOT EXISTS hubspot_social_connections (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id                 UUID NOT NULL UNIQUE,
  hub_id                   BIGINT,
  hubspot_user_id          BIGINT,
  hubspot_email            TEXT,
  encrypted_refresh_token  TEXT NOT NULL,
  encrypted_access_token   TEXT,
  access_expires_at        TIMESTAMPTZ,
  scopes                   TEXT,
  status                   TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'needs_reconnect')),
  connected_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);
