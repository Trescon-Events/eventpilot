-- Signals phase 2 (2026-12-27): automatic canonical-tag fix. Which GitHub repo and file each managed domain's main page lives in.
alter table signal_managed_domains add column if not exists org text;        -- 'trescon' | 'difc' (which GitHub token to use)
alter table signal_managed_domains add column if not exists repo text;       -- 'Owner/name'
alter table signal_managed_domains add column if not exists page_path text;  -- the static file holding the home page <head>; NULL = no automatic fix
update signal_managed_domains set org='trescon', repo='Trescon-Events/AI-Infranext-Series', page_path='index.html' where domain='aiinfranext.com' and repo is null;
update signal_managed_domains set org='trescon', repo='Trescon-Events/worldaishow-series', page_path='index.html' where domain='worldaishow.com' and repo is null;
update signal_managed_domains set org='difc', repo='DIFC-Innovation-Hub-Events/dubaifintechsummit-web', page_path=null where domain='dubaifintechsummit.com' and repo is null;  -- Astro layout, not a static file: stays a human step
