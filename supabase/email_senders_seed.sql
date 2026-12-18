-- Email Senders seed (2026-12-17): what is already known from the outreach-tenant setup. Idempotent.
-- Event links start empty; they are assigned in the app. Main event domains beyond the two below are added in the app.

insert into email_tenants (name, default_domain, admin_contact, licences_total, licences_used, notes) values
  ('tresconoutreach', 'trescon.events', 'admin@tresconoutreach.onmicrosoft.com', 20, 13, 'Outreach tenant: 20 x Microsoft 365 Business Basic via a vendor. Cold outreach and later bulk campaigns, kept away from the main event domains. Default domain trescon.events is not used for sending.'),
  ('tresconglobalsolutions', null, null, null, null, 'Corporate tenant (staff mail, EventPilot SSO). Also holds a few lookalike sending domains.')
on conflict (name) do nothing;

-- Outreach sending domains (tenant tresconoutreach). Registrar and DNS host: GoDaddy, edited by us.
insert into email_domains (domain, kind, audience, purpose, tenant_id, registrar, dns_host, dns_editor, lifecycle, notes)
select v.domain, 'outreach', v.audience, v.purpose, t.id, 'GoDaddy', 'GoDaddy', 'us', 'warming',
       'DNS verified 2026-12-17: MX, SPF, DKIM (selector1/2), autodiscover, DMARC p=quarantine (no report address yet).'
from (values
  ('wais-insights.com',     'commercial', 'Commercial outreach, World AI Show'),
  ('wfs-insights.com',      'commercial', 'Commercial outreach, World FinTech Show'),
  ('aiinfra-insights.com',  'commercial', 'Commercial outreach, AI InfraNext'),
  ('dfs-highlights.com',    'commercial', 'Commercial outreach, Dubai FinTech Summit'),
  ('wais-updates.com',      'delegates',  'Delegate outreach, World AI Show'),
  ('dfs-updates.com',       'delegates',  'Delegate outreach, Dubai FinTech Summit'),
  ('wfs-updates.com',       'delegates',  'Delegate outreach, World FinTech Show'),
  ('aiinfra-updates.com',   'delegates',  'Delegate outreach, AI InfraNext'),
  ('founders-grandslam.com','both',       'Commercial and delegate outreach, Founders Grand Slam')
) as v(domain, audience, purpose)
cross join (select id from email_tenants where name = 'tresconoutreach') t
on conflict (domain) do nothing;

insert into email_domains (domain, kind, audience, purpose, tenant_id, registrar, dns_host, dns_editor, lifecycle, notes)
select 'foundersgrandslam.com', 'main_event', 'none', 'Main Founders Grand Slam event domain. Has no mailboxes; kept clean of cold outreach.', null, null, 'Cloudflare', 'us', 'active',
       'DNS on Cloudflare. DMARC p=quarantine set 2026-12-17.'
on conflict (domain) do nothing;

insert into email_domains (domain, kind, audience, purpose, tenant_id, dns_editor, lifecycle, notes) values
  ('dubaifintechsummit.com', 'main_event', 'none', 'Main Dubai FinTech Summit event domain (DIFC-owned).', null, 'difc', 'active', 'Carries Amazon SES records. Check Google Postmaster reputation before any HubSpot bulk send.'),
  ('worldaishow.com',        'main_event', 'none', 'Main World AI Show domain.', null, 'us', 'active', null),
  ('aiinfranext.com',        'main_event', 'none', 'Main AI InfraNext event domain.', null, 'us', 'active', 'Verified in Google Postmaster (digital@) 15 Dec 2026.'),
  ('worldfintechshow.com',   'main_event', 'none', 'Main World FinTech Show domain.', null, 'us', 'active', 'Verified in Google Postmaster (digital@) 15 Dec 2026.')
on conflict (domain) do nothing;

insert into email_domains (domain, kind, audience, purpose, tenant_id, dns_editor, lifecycle, notes)
select v.domain, v.kind, 'none', v.purpose, t.id, 'us', 'active', v.notes
from (values
  ('tresconglobal.com',      'transactional', 'Transactional mail (EventPilot notices, Resend) and staff mail.', null),
  ('ai2047-updates.com',     'other', 'Lookalike sending domain in the corporate tenant.', 'Unconfirmed whether this is used for cold outreach.'),
  ('fsf-updates.com',        'other', 'Lookalike sending domain in the corporate tenant.', 'Unconfirmed whether this is used for cold outreach.'),
  ('reg3-updates.com',       'other', 'Lookalike sending domain in the corporate tenant.', 'Unconfirmed whether this is used for cold outreach.'),
  ('vault2047-updates.com',  'other', 'Lookalike sending domain in the corporate tenant.', 'Unconfirmed whether this is used for cold outreach.')
) as v(domain, kind, purpose, notes)
cross join (select id from email_tenants where name = 'tresconglobalsolutions') t
on conflict (domain) do nothing;

-- Unused default domain of the outreach tenant.
insert into email_domains (domain, kind, audience, purpose, tenant_id, lifecycle, notes)
select 'trescon.events', 'other', 'none', 'Default domain of the outreach tenant. Not used for sending.', t.id, 'planned', 'Decide later whether to keep or drop.'
from email_tenants t where t.name = 'tresconoutreach'
on conflict (domain) do nothing;

-- The 13 outreach mailboxes. Warmup started 2026-12-17 in Mailivery; send-ready 28 days later. Defender cap 100 a day.
insert into email_mailboxes (domain_id, address, display_name, person, audience, licence_state, warmup_tool, warmup_started_at, daily_limit, lifecycle)
select d.id, v.address, v.person, v.person, v.audience, 'licensed', 'Mailivery', date '2026-12-17', 100, 'warming'
from (values
  ('shrikanth@wais-insights.com',     'wais-insights.com',     'Shrikanth Prabhu', 'commercial'),
  ('shrikanth@wfs-insights.com',      'wfs-insights.com',      'Shrikanth Prabhu', 'commercial'),
  ('shrikanth@aiinfra-insights.com',  'aiinfra-insights.com',  'Shrikanth Prabhu', 'commercial'),
  ('suresh@dfs-highlights.com',       'dfs-highlights.com',    'Suresh',           'commercial'),
  ('vinay@wais-insights.com',         'wais-insights.com',     'Vinay',            'commercial'),
  ('vinay@founders-grandslam.com',    'founders-grandslam.com','Vinay',            'commercial'),
  ('sapna@wais-insights.com',         'wais-insights.com',     'Sapna Kale',       'commercial'),
  ('syed@dfs-updates.com',            'dfs-updates.com',       'Syed',             'delegates'),
  ('swapna@wais-updates.com',         'wais-updates.com',      'Swapna',           'delegates'),
  ('swapna@wfs-updates.com',          'wfs-updates.com',       'Swapna',           'delegates'),
  ('suraj@aiinfra-updates.com',       'aiinfra-updates.com',   'Suraj Shetty',     'delegates'),
  ('suraj@founders-grandslam.com',    'founders-grandslam.com','Suraj Shetty',     'delegates'),
  ('suraj@wais-updates.com',          'wais-updates.com',      'Suraj Shetty',     'delegates')
) as v(address, domain, person, audience)
join email_domains d on d.domain = v.domain
on conflict (address) do nothing;
