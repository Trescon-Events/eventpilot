-- When a person's HubSpot sign-in lapses while they still have posts waiting (2026-12-27): the background job emails them, at most once a day. This remembers when.
alter table hubspot_social_connections add column if not exists reconnect_nudged_at timestamptz;
