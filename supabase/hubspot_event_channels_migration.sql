-- HubSpot Social publishing, stage 3: which HubSpot channels belong to which event, and bookkeeping for posts sent through HubSpot.
create table if not exists event_hubspot_channels (
  event_id    uuid not null references events(id) on delete cascade,
  channel_id  text not null,            -- HubSpot channelId, e.g. 'YouTube:UCwaR6GK…' or 'LinkedInCompanyPage:83479726'
  network     text not null,            -- FACEBOOK | INSTAGRAM | LINKEDIN | TWITTER | YOUTUBE | TIKTOK
  name        text not null,
  handle      text,
  updated_by  uuid,
  updated_at  timestamptz not null default now(),
  primary key (event_id, channel_id)
);
alter table event_hubspot_channels enable row level security;  -- service role only

alter table short_publications add column if not exists hubspot_guid text;
alter table short_publications add column if not exists created_by_staff_id uuid;
alter table short_publications drop constraint if exists short_publications_channel_kind_check;
alter table short_publications add constraint short_publications_channel_kind_check check (channel_kind in ('postiz', 'youtube', 'hubspot'));
