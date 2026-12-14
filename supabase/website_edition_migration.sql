-- Website module: a site is its own thing and points at ONE event workspace as its CURRENT edition. NOT YET APPLIED (needs Madhu's OK).
-- event_sites.event_id stays the site's permanent anchor (all website tables are keyed on it); current_event_id is the edition the site serves now.
-- Rollover (e.g. DFS 2026 -> 2027) = change current_event_id; nothing else moves. Reference docs, figures and the event-workspace link follow it.
alter table event_sites add column if not exists current_event_id uuid references events(id) on delete set null;
update event_sites set current_event_id = event_id where current_event_id is null;
create index if not exists event_sites_current_event_idx on event_sites (current_event_id);
