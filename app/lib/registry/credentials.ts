/*
  Credentials registry — the single list of every secret/API key/token the
  platform depends on: where it lives, which login owns the account, the
  direct console URL, and how to rotate it. Rendered at Admin → Settings →
  Keys & Credentials, and enforced by `npm run check:keys` (CI): any new
  secret-looking env var read in the code MUST be listed here (or in
  NOT_SECRET_VARS with a reason), so the list can never silently go stale.

  Created 2026-10-22 after the Railway security incident, when rotating keys
  meant hunting for which Google/Cloudflare/Microsoft login owned what.

  RULES
  - Names and URLs only. NEVER put a secret value in this file.
  - Adding a new platform, API key or secret anywhere (env var, GitHub
    Actions secret, DB-stored token, external system)? Add it here in the same
    change. The CI check catches env vars; the other kinds are on you.
  - `login` is the account to sign in with. If you do not know, write
    'confirm' and fix it the first time someone signs in.
  - As of 2026-10-22 Madhu (md@tresconglobal.com) is the only EventPilot
    admin and builder. [former developer address] (the former developer) no longer owns anything.
*/

export type CredentialStore = 'railway' | 'github-actions' | 'database' | 'external'

/** How a rotation behaves — decides the order and the risk. */
export type RotateMode =
  | 'old-stays'   // console lets you add a new one; old keeps working until you delete it
  | 'old-dies'    // regenerating kills the old value immediately
  | 'must-match'  // must be changed in two or more places at the same moment
  | 'none'        // the platform offers no rotation (note says what to do instead)

export type CredentialGroup =
  | 'Hosting & database'
  | 'Sign-in & email'
  | 'AI & media'
  | 'File storage'
  | 'CRM, social & marketing'
  | 'Source control & CI'
  | 'Event platforms'
  | 'Cron & webhooks'
  | 'Other systems'

export interface Credential {
  id: string
  platform: string
  group: CredentialGroup
  what: string
  /** Env var / secret names only (never values). */
  vars: string[]
  stores: CredentialStore[]
  /** Other places that must hold the same value. */
  alsoSet?: string
  consoleUrl: string
  /** Which login owns the account. */
  login: string
  rotate: string
  mode: RotateMode
  note?: string
}

export const CREDENTIALS: Credential[] = [
  /* ── Hosting & database ───────────────────────────────────────────── */
  {
    id: 'railway', platform: 'Railway', group: 'Hosting & database',
    what: 'Hosts the app; holds every env var below. Signs in with GitHub.',
    vars: [], stores: ['external'],
    consoleUrl: 'https://railway.com/project/26f95192-091d-48d0-a4f9-f8cc4549b8a4',
    login: 'webadmin@tresconglobal.com (billing; sign in with GitHub)',
    rotate: 'Variables tab → edit → Deploy. Hobby→Pro upgrade done 22 Oct 2026 (Hobby builds were restored last during the incident).',
    mode: 'none',
  },
  {
    id: 'supabase-main', platform: 'Supabase (EventPilot DB)', group: 'Hosting & database',
    what: 'Main database. The service-role key is full access.',
    vars: ['SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_DB_PASSWORD'], stores: ['railway', 'github-actions'],
    alsoSet: 'GitHub Actions secrets SUPABASE_SERVICE_ROLE_KEY and SUPABASE_URL',
    consoleUrl: 'https://supabase.com/dashboard/project/yuyxfxoevztugtfgduks/settings/api-keys',
    login: 'confirm (CLAUDE.md says [former developer address] — stale)',
    rotate: 'Settings → API Keys → New secret key (new sb_secret_ style). DB password: Settings → Database → Reset password (used live by SmartExcel, so only at deploy time).',
    mode: 'old-stays',
    note: 'The new-style secret key may not work with every client library — test one deploy before revoking the legacy key.',
  },
  {
    id: 'supabase-test', platform: 'Supabase (eventpilot-test, Finance Portal sandbox)', group: 'Hosting & database',
    what: 'Separate test database (fake data only) for Fouzan to build and test the Finance Portal. Holds no real data; not connected to Railway.',
    vars: [], stores: ['external'],
    consoleUrl: 'https://supabase.com/dashboard/project/cuefzxswtragpnopfbzq/settings/api-keys',
    login: 'md@tresconglobal.com (same Supabase organisation)',
    rotate: 'Settings → API Keys / Database → reset password, then give Fouzan the new values. Safe to delete the whole project when testing ends.',
    mode: 'none',
  },
  {
    id: 'godaddy', platform: 'GoDaddy (domain registrar)', group: 'Hosting & database',
    what: 'Registrar for most sending domains. Optional READ-ONLY Personal Access Token (domains.domain:read only) pasted in Domains > All domains; stored encrypted in the database (global_integration_secrets, id godaddy_pat). Used once a day to read expiry and auto-renew so no domain lapses unnoticed. It cannot change or buy anything.',
    vars: [], stores: ['database', 'external'],
    consoleUrl: 'https://developer.godaddy.com/personal-access-token',
    login: 'the GoDaddy account that owns the domains',
    rotate: 'developer.godaddy.com/personal-access-token: Revoke the old token, Generate Token with only domains.domain:read, then Replace token in Domains > All domains. Tokens expire after at most 1 year: renew it before then.',
    mode: 'none',
  },
  {
    id: 'godaddy-write', platform: 'GoDaddy write token (DNS and auto-renew)', group: 'Hosting & database',
    what: 'Second GoDaddy Personal Access Token with domains.domain:read, domains.domain:update and domains.dns:update, pasted in Domains > All domains and stored encrypted in the database (global_integration_secrets, id godaddy_write_pat). Used only for admin-approved DNS fixes and auto-renew changes. It cannot buy, pay for or transfer domains.',
    vars: [], stores: ['database', 'external'],
    consoleUrl: 'https://developer.godaddy.com/personal-access-token',
    login: 'the GoDaddy account that owns the domains',
    rotate: 'developer.godaddy.com/personal-access-token: revoke the old token, generate a new one with the same three permissions, then Replace token in Domains > All domains. Tokens expire after at most 1 year.',
    mode: 'none',
  },
  {
    id: 'cloudflare-dns', platform: 'Cloudflare DNS edit token (Email Senders)', group: 'Hosting & database',
    what: 'Cloudflare API token with Zone:DNS:Edit and Zone:Zone:Read on all zones, pasted in Domains > DNS fixes and stored encrypted in the database (global_integration_secrets, id cloudflare_dns_pat). Used only to apply admin-approved (or allowlisted automatic) email-authentication DNS records. It has no Workers, security or cache rights.',
    vars: [], stores: ['database', 'external'],
    consoleUrl: 'https://dash.cloudflare.com/profile/api-tokens',
    login: 'md@tresconglobal.com (Cloudflare Trescon account)',
    rotate: 'dash.cloudflare.com/profile/api-tokens: roll or delete the token, create a new one with the same two permissions, then Replace token in Domains > DNS fixes.',
    mode: 'none',
  },
  {
    id: 'microsoft-graph-domains', platform: 'Microsoft Graph app (domain automation, outreach tenant)', group: 'Hosting & database',
    what: 'App registration in the tresconoutreach Microsoft 365 tenant with the Graph APPLICATION permission Domain.ReadWrite.All (admin-consented). Tenant id, client id and client secret are pasted in Domains > Settings and stored encrypted in the database (global_integration_secrets, id msgraph_tresconoutreach). Adds domains to the tenant, publishes the ownership record, sets MX. It cannot touch mailboxes or mail.',
    vars: [], stores: ['database', 'external'],
    consoleUrl: 'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade',
    login: 'an admin of the tresconoutreach tenant (MFA)',
    rotate: 'Entra > App registrations > EventPilot domains > Certificates & secrets: create a new secret, paste it in Domains > Settings > Microsoft 365 (Replace), then delete the old secret. Secrets expire after at most 24 months.',
    mode: 'none',
  },
  {
    id: 'google-postmaster', platform: 'Google OAuth (Postmaster Tools)', group: 'Hosting & database',
    what: 'OAuth client id and secret from a Google Cloud project with the Gmail Postmaster Tools API enabled, plus the refresh token from one sign-in by the account that owns the Postmaster domains. Stored encrypted in the database (global_integration_secrets, id google_oauth). Scopes: postmaster.domain and postmaster.traffic.readonly.',
    vars: [], stores: ['database', 'external'],
    consoleUrl: 'https://console.cloud.google.com/apis/credentials',
    login: 'the digital@ Google account that owns the Postmaster domains',
    rotate: 'Google Cloud console > Credentials: reset the client secret, paste the new value in Domains > Settings > Google (Save), then Connect Google again. To revoke access: myaccount.google.com/permissions.',
    mode: 'none',
  },
  {
    id: 'mailivery', platform: 'Mailivery (email warmup)', group: 'Hosting & database',
    what: 'Email warmup service for the 13 outreach mailboxes. The API key is pasted in Marketing > Email Senders and stored encrypted in the database (global_integration_secrets, id mailivery_api_key); it is read-only use for health scores. Mailivery also holds a Microsoft 365 admin-consent app in the outreach tenant (Enterprise applications: Mailivery.io SMTP/IMAP OAuth), which must be deleted there if Mailivery is ever cancelled.',
    vars: [], stores: ['database', 'external'],
    consoleUrl: 'https://app.mailivery.io',
    login: 'the account that bought the plan (Madhu)',
    rotate: 'Mailivery > Settings > Team Settings > API Access: generate a new key, then Replace key in Marketing > Email Senders. Also review the Entra enterprise app when leaving Mailivery.',
    mode: 'none',
  },
  {
    id: 'email-vault', platform: 'Email Senders password vault key', group: 'Hosting & database',
    what: 'Encrypts mailbox passwords stored in the Email Senders vault (AES-256-GCM). The vault stays off until this is set. Separate from the OAuth key on purpose.',
    vars: ['EMAIL_VAULT_KEY'], stores: ['railway'],
    consoleUrl: 'https://railway.com/project/26f95192-091d-48d0-a4f9-f8cc4549b8a4',
    login: 'webadmin@tresconglobal.com',
    rotate: 'Do NOT just change it: every saved mailbox password becomes unreadable. Re-save the passwords after changing, or add a re-encrypt step first.',
    mode: 'none',
  },
  {
    id: 'oauth-encryption', platform: 'Token encryption key', group: 'Hosting & database',
    what: 'Encrypts saved OAuth tokens and global secrets in the database (AES-256-GCM).',
    vars: ['OAUTH_TOKEN_ENCRYPTION_KEY'], stores: ['railway'],
    consoleUrl: 'https://railway.com/project/26f95192-091d-48d0-a4f9-f8cc4549b8a4',
    login: 'webadmin@tresconglobal.com',
    rotate: 'Do NOT just change it: every saved token becomes unreadable. Needs a re-encrypt migration or re-connecting each integration.',
    mode: 'none',
  },
  {
    id: 'session', platform: 'Session signing', group: 'Hosting & database',
    what: 'Signs the login cookie. Changing it signs everyone out once.',
    vars: ['SESSION_SECRET'], stores: ['railway'],
    consoleUrl: 'https://railway.com/project/26f95192-091d-48d0-a4f9-f8cc4549b8a4',
    login: 'webadmin@tresconglobal.com',
    rotate: 'Generate a random value (openssl rand -hex 32), set in Railway, deploy.',
    mode: 'old-dies',
  },

  /* ── Sign-in & email ──────────────────────────────────────────────── */
  {
    id: 'microsoft-sso', platform: 'Microsoft Entra — staff sign-in & mail', group: 'Sign-in & email',
    what: 'Microsoft 365 sign-in for everyone, and email sent as a person (Graph). Password sign-in was removed 22 Oct 2026; this is the ONLY way in. The Emails module also READS producers\' inboxes with the same Mail.ReadWrite application permission, only to detect replies and bounces to emails it sent (it stores the type of each reply, never its text). That permission covers every mailbox unless an Exchange Application Access Policy limits it to the producers\' mailboxes (recommended).',
    vars: ['MICROSOFT_CLIENT_ID', 'MICROSOFT_CLIENT_SECRET', 'MICROSOFT_TENANT_ID'], stores: ['railway'],
    consoleUrl: 'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationMenuBlade/~/Credentials/appId/1eb65a1b-849d-414f-88f4-e0faf812fbfc',
    login: 'md@tresconglobal.com',
    rotate: 'Certificates & secrets → New client secret (copy the Value, not the Secret ID) → put in Railway → deploy → delete the old one.',
    mode: 'old-stays',
    note: 'Never delete the old secret before Railway has the new one — sign-in and Graph mail both stop.',
  },
  {
    id: 'azure-docs', platform: 'Azure — sensitive documents (UAE)', group: 'Sign-in & email',
    what: 'Stores passports/IDs in Azure Blob (account tresconeventpilotdocs). App "EventPilot Documents (Railway)".',
    vars: ['AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET', 'AZURE_TENANT_ID', 'AZURE_STORAGE_ACCOUNT', 'AZURE_DOCS_CONTAINER', 'AZURE_LICENSE_CONTAINER'], stores: ['railway'],
    consoleUrl: 'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationMenuBlade/~/Credentials/appId/2c9c8041-c85c-484d-80fc-7acb4cb4a938',
    login: 'md@tresconglobal.com',
    rotate: 'Certificates & secrets → New client secret. Only AZURE_CLIENT_SECRET is secret; the other AZURE_* are IDs/names.',
    mode: 'old-stays',
    note: 'Also review the storage account\'s own access keys in the Azure portal — the code does not use them, so disable if enabled.',
  },
  {
    id: 'resend', platform: 'Resend', group: 'Sign-in & email',
    what: 'System email (internal notices, approvals, vendor-portal invites/OTPs). Sends from noreply@eventpilot.tresconglobal.com, so the key MUST come from the Resend account where that domain is verified.',
    vars: ['RESEND_API_KEY', 'RESEND_FROM', 'RESEND_FROM_EMAIL'], stores: ['railway'],
    consoleUrl: 'https://resend.com/domains',
    login: 'The Resend account that shows eventpilot.tresconglobal.com as Verified on its Domains page. NOT webadmin@tresconglobal.com — that account has no domain and cannot send (found 22 Oct 2026).',
    rotate: 'In the right account: API keys → Create API key (sending access, that domain) → Railway RESEND_API_KEY → deploy → send a test (vendor-portal invite) → delete old. RESEND_FROM / RESEND_FROM_EMAIL are just the sender address, not secrets.',
    mode: 'old-stays',
    note: 'A key from the wrong account fails every send (vendor invites showed only "Could not create the login"). The Staff Portal has its own RESEND_API_KEY — check whether it is the same key before deleting the old one.',
  },
  {
    id: 'turnstile', platform: 'Cloudflare Turnstile', group: 'Sign-in & email',
    what: 'Bot check on the vendor portal sign-in. Widget "eventpilot.tresconglobal.com (Spin)".',
    vars: ['TURNSTILE_SECRET_KEY'], stores: ['railway'],
    consoleUrl: 'https://dash.cloudflare.com/?to=/:account/turnstile',
    login: 'md@tresconglobal.com (Cloudflare admin)',
    rotate: 'Edit widget → Rotate secret key (choose the option that keeps the old one valid for a while).',
    mode: 'old-stays',
  },

  /* ── AI & media ───────────────────────────────────────────────────── */
  {
    id: 'gemini', platform: 'Google Gemini (AI Studio)', group: 'AI & media',
    what: 'Announcement copy, bios, intelligence features, Smart Data. Project "Default Gemini Project".',
    vars: ['GEMINI_API_KEY'], stores: ['railway', 'github-actions'],
    alsoSet: 'GitHub Actions secret GEMINI_API_KEY, and the Railway variable GEMINI_API_KEY of the EventPilot service, then deploy. The data-worker service uses the key from there, not the one pasted in EventPilot.',
    consoleUrl: 'https://aistudio.google.com/apikey',
    login: 'confirm (which Google account created the key)',
    rotate: 'Create API key in the same project → Railway + GitHub secret → deploy → delete old.',
    mode: 'old-stays',
  },
  {
    id: 'audo', platform: 'Audo AI', group: 'AI & media',
    what: 'Studio sound clean-up in the first pass of session videos (Enhance voice: noise and echo removed). Pay as you go, 5 credits (5 cents) a minute; the account balance is topped up by hand at audo.ai/credits.',
    vars: ['AUDO_API_KEY'], stores: ['railway'],
    consoleUrl: 'https://audo.ai/keys',
    login: 'md@tresconglobal.com',
    rotate: 'audo.ai/keys → create a new key (copy it when shown: it is not shown again) → Railway video-worker variable → deploy → delete the old key.',
    note: 'Only the session-video worker reads it (full or all role). If it is missing or the balance runs out, videos set to Studio audio fall back to the built-in clean-up and say so on the Prepare card. Check the balance at audo.ai/credits.',
    mode: 'old-stays',
  },
  {
    id: 'openai', platform: 'OpenAI', group: 'AI & media',
    what: 'Image generation, fallback text models, and word-level speech-to-text for short-clip captions (Whisper, on the video worker).',
    vars: ['OPENAI_API_KEY'], stores: ['railway'],
    consoleUrl: 'https://platform.openai.com/api-keys',
    login: 'confirm',
    rotate: 'Create new secret key (sk-proj-…) with the Copy button → verify it starts with sk- → Railway → deploy → delete old. Check Usage for anything unexpected.',
    note: 'Set on BOTH Railway services: the web app and the session-video worker (shorts captions, since 1 Dec 2026). On 22 Oct 2026 a truncated copy (start of the key missing) caused "Incorrect API key" in Clean Photo. Always check the pasted value begins with sk-.',
    mode: 'old-stays',
  },
  {
    id: 'fal', platform: 'fal.ai', group: 'AI & media',
    what: 'Photo upscaler ("Make it High-Res", Topaz model). Pay-as-you-go, key named "EventPilot - to generate images".',
    vars: ['FAL_API_KEY'], stores: ['railway'],
    consoleUrl: 'https://fal.ai/dashboard/keys',
    login: 'account named "Trescon" (confirm email)',
    rotate: 'API Keys → Add key (API scope) → Railway → deploy → delete old. Low-balance alert recommended at $5.',
    mode: 'old-stays',
  },
  {
    id: 'firecrawl', platform: 'Firecrawl', group: 'AI & media',
    what: 'Web scraping for Market Intel and KB Intel, and reading company lists in Smart Data.',
    vars: ['FIRECRAWL_API_KEY'], stores: ['railway'],
    alsoSet: 'Railway variable FIRECRAWL_API_KEY of the EventPilot service, then deploy. The data-worker service uses the key from there, not the one pasted in EventPilot.',
    consoleUrl: 'https://www.firecrawl.dev/app/api-keys',
    login: 'confirm',
    rotate: 'Create API key → Railway → deploy → delete old.',
    mode: 'old-stays',
  },
  {
    id: 'serper', platform: 'Serper', group: 'AI & media',
    what: 'Web, video and image search for KB Intel and Speaker Proposals research, and the website finder in Smart Data.',
    vars: ['SERPER_API_KEY'], stores: ['railway'],
    alsoSet: 'Railway variable SERPER_API_KEY of the EventPilot service, then deploy. The data-worker service uses the key from there, not the one pasted in EventPilot.',
    consoleUrl: 'https://serper.dev/api-keys',
    login: 'confirm',
    rotate: 'Regenerate (old dies at once) → Railway → deploy.',
    mode: 'old-dies',
  },
  {
    id: 'photoroom', platform: 'PhotoRoom', group: 'AI & media',
    what: 'Background removal for speaker photos.',
    vars: ['PHOTOROOM_API_KEY'], stores: ['railway'],
    consoleUrl: 'https://app.photoroom.com/api-dashboard',
    login: 'confirm',
    rotate: 'Create new key → Railway → deploy → delete old.',
    mode: 'old-stays',
  },
  {
    id: 'cloudconvert', platform: 'CloudConvert', group: 'AI & media',
    what: 'File conversion.',
    vars: ['CLOUDCONVERT_API_KEY'], stores: ['railway'],
    consoleUrl: 'https://cloudconvert.com/dashboard/api/v2/keys',
    login: 'md@tresconglobal.com',
    rotate: 'Dashboard → API → Authorization → API keys → Create (user.read, task.read, task.write) → Railway → deploy → revoke old.',
    mode: 'old-stays',
  },
  {
    id: 'canva', platform: 'Canva Connect', group: 'AI & media',
    what: 'Canva integration "Event Pilot" (client ID OC-AZ8TfXq-4SDg). Developer changes need MFA enabled on the Canva account.',
    vars: ['CANVA_CLIENT_ID', 'CANVA_CLIENT_SECRET'], stores: ['railway'],
    consoleUrl: 'https://www.canva.com/developers/integrations/connect-api',
    login: 'confirm (the developer account avatar shows "A")',
    rotate: 'Your integrations → Event Pilot → Configuration → Generate another secret → Railway → deploy → delete old.',
    mode: 'old-stays',
  },

  /* ── File storage ─────────────────────────────────────────────────── */
  {
    id: 'r2-docuhub', platform: 'Cloudflare R2 — DocuHub', group: 'File storage',
    what: 'DocuHub documents bucket (docuhub-documents).',
    vars: ['DOCUHUB_R2_ACCESS_KEY_ID', 'DOCUHUB_R2_SECRET_ACCESS_KEY', 'DOCUHUB_R2_ACCOUNT_ID', 'DOCUHUB_R2_BUCKET'], stores: ['railway'],
    consoleUrl: 'https://dash.cloudflare.com/?to=/:account/r2/api-tokens',
    login: 'md@tresconglobal.com (Cloudflare admin)',
    rotate: 'R2 → Manage API tokens → Create Account API token (Object Read & Write, bucket docuhub-documents). Save the Access Key ID (32 chars) AND Secret Access Key (64 chars) — NOT the "token value". → Railway → deploy → delete old token "EventPilot-DocuHub-Docs".',
    mode: 'old-stays',
  },
  {
    id: 'r2-session-videos', platform: 'Cloudflare R2 — Session Videos', group: 'File storage',
    what: 'Session video bucket (private): originals, 720p proxies and audio. Read by the video worker on Railway too.',
    vars: ['VIDEO_R2_ACCESS_KEY_ID', 'VIDEO_R2_SECRET_ACCESS_KEY', 'VIDEO_R2_ACCOUNT_ID', 'VIDEO_R2_BUCKET'], stores: ['railway'],
    consoleUrl: 'https://dash.cloudflare.com/?to=/:account/r2/api-tokens',
    login: 'md@tresconglobal.com (Cloudflare admin)',
    rotate: 'R2 → Manage API tokens → Create Account API token (Object Read & Write, the session-videos bucket). Save the Access Key ID AND Secret Access Key. → Set the new values on BOTH Railway services (EventPilot and the video worker) → deploy → delete the old token. The bucket also needs a CORS rule allowing PUT from https://eventpilot.tresconglobal.com and exposing the ETag header (browser uploads).',
    mode: 'old-stays',
  },
  {
    id: 'r2-kb', platform: 'Cloudflare R2 — Knowledge Base', group: 'File storage',
    what: 'KB bucket (eventpilot-kb).',
    vars: ['KB_R2_ACCESS_KEY_ID', 'KB_R2_SECRET_ACCESS_KEY', 'KB_R2_ACCOUNT_ID', 'KB_R2_BUCKET'], stores: ['railway'],
    consoleUrl: 'https://dash.cloudflare.com/?to=/:account/r2/api-tokens',
    login: 'md@tresconglobal.com (Cloudflare admin)',
    rotate: 'Same page → Create Account API token (bucket eventpilot-kb) → Railway → deploy → delete old token "eventpilot-kb".',
    mode: 'old-stays',
  },
  {
    id: 'google-site-ops', platform: 'Google Cloud — Site Operations service account', group: 'File storage',
    what: 'Service account eventpilot-siteops@eventpilot-site-operations.iam.gserviceaccount.com (Site Ops / Google APIs).',
    vars: ['GOOGLE_SERVICE_ACCOUNT_KEY'], stores: ['railway'],
    consoleUrl: 'https://console.cloud.google.com/iam-admin/serviceaccounts?authuser=4&project=eventpilot-site-operations',
    login: 'md@tresconglobal.com — Google account index 4 ("md-org"). Other Google accounts cannot see this project.',
    rotate: 'Service account → Keys → Add key → JSON → Railway → deploy → delete old key.',
    mode: 'old-stays',
    note: 'Always use ?authuser=4 — fresh tabs silently open the wrong Google account.',
  },
  {
    id: 'github-app-dfs-website-admin', platform: 'GitHub App — DFS Website Admin (DIFC org)', group: 'Source control & CI',
    what: 'GitHub App dfs-website-admin (App ID 6166043, installation 191628245) in org DIFC-Innovation-Hub-Events. Installed ONLY on dubaifintechsummit-web (the rebuilt Astro site; the old dubaifintechsummit-site repo is retired), Contents read/write + Metadata read, webhook off. EventPilot Website Admin uses it to commit website-admin-overrides.json (an approved change); a GitHub Action then applies it to the site.',
    vars: ['GITHUB_APP_ID', 'GITHUB_APP_INSTALLATION_ID', 'GITHUB_APP_PRIVATE_KEY_B64'], stores: ['railway'],
    alsoSet: 'Also set in .env.local for local dev. NOT yet set on Railway (publish stays off until it is).',
    consoleUrl: 'https://github.com/organizations/DIFC-Innovation-Hub-Events/settings/apps/dfs-website-admin/credentials',
    login: 'GitHub account tresconevents (owner of the DIFC-Innovation-Hub-Events org).',
    rotate: 'App > Credentials > Key pairs > New key (downloads a .pem) > base64 it on one line into GITHUB_APP_PRIVATE_KEY_B64 on Railway > deploy > delete the old key.',
    mode: 'old-stays',
    note: 'The private key is the secret; App ID and installation ID are not. The .pem was downloaded to ~/Downloads on 2026-12-11 and should be deleted after it is stored.',
  },
  {
    id: 'google-drive-picker', platform: 'Google Drive Picker — OAuth 2.0 Client', group: 'File storage',
    what: 'OAuth 2.0 Web Client ID for the Google Drive Picker (session video import). The client ID is public (NEXT_PUBLIC_*); the API key restricts Picker API access.',
    vars: ['NEXT_PUBLIC_GOOGLE_DRIVE_CLIENT_ID', 'NEXT_PUBLIC_GOOGLE_DRIVE_API_KEY'], stores: ['railway'],
    alsoSet: 'Also set in .env.local for local dev',
    consoleUrl: 'https://console.cloud.google.com/apis/credentials?authuser=4&project=eventpilot-site-operations',
    login: 'md@tresconglobal.com — Google account index 4 ("md-org"). Project: eventpilot-site-operations.',
    rotate: 'Create new OAuth 2.0 Client ID or new API key (restrict to Picker API) → update Railway + .env.local → deploy. Authorized JS origins must include https://eventpilot.tresconglobal.com and http://localhost:3000.',
    mode: 'old-stays',
    note: 'Enable "Google Picker API" and "Google Drive API" in APIs & Services → Enable APIs & Services for this project.',
  },

  /* ── CRM, social & marketing ──────────────────────────────────────── */
  {
    id: 'google-ads-reporting', platform: 'Google Ads — read-only reporting (OAuth client + grant)', group: 'CRM, social & marketing',
    what: 'Website Admin > Ads & campaigns: budgets, campaign status, keywords and search terms via the Google Ads API (reports only, no changes). The OAuth client ID/secret and the refresh token are stored encrypted in the DB (Global Integration Secrets: google_ads_oauth_client_id, google_ads_oauth_client_secret, google_ads_refresh_token); no env var.',
    vars: [], stores: ['database'],
    consoleUrl: 'https://console.cloud.google.com/google/ads-apis/overview?project=dfs-daily-summary',
    login: 'Google Cloud project dfs-daily-summary (owner digital@tresconglobal.com) holds the Google Ads API access level (Explorer, granted 2026-12-14; developer tokens were retired Sept 2026). The grant is made by digital@tresconglobal.com, which owns the Trescon manager account 858-813-1591 (login-customer-id).',
    rotate: 'Cloud console > APIs & Services > Credentials (project dfs-daily-summary): create a new OAuth client, paste it in Website Admin > Ads & campaigns, then Connect Google Ads again (revoke the old grant at myaccount.google.com/permissions).',
    mode: 'old-stays',
    note: 'The OAuth client must be created in dfs-daily-summary with redirect URI https://eventpilot.tresconglobal.com/api/admin/google-ads/callback (+ http://localhost:3000/...). Explorer allows 2,880 production operations a day; Basic needs brand verification of the project. If the consent screen is in Testing mode the refresh token expires after 7 days.',
  },
  {
    id: 'youtube-oauth', platform: 'YouTube — OAuth client + connected channels', group: 'CRM, social & marketing',
    what: 'Session-video upload to YouTube. The Google OAuth client ID/secret are pasted at Admin → Settings → Global Integrations (stored encrypted in the DB, no env var); each connected channel stores its own encrypted refresh token in youtube_connections. Each event picks its channel on its Integrations page.',
    vars: [], stores: ['database'],
    consoleUrl: 'https://console.cloud.google.com/auth/clients?project=eventpilot-youtube',
    login: 'OAuth client: Google Cloud project "EventPilot YouTube" (eventpilot-youtube), owned by digital@tresconglobal.com, created 2026-11-26; consent screen External + In production (unverified until the YouTube API audit). Channels: each channel OWNER connects once (a YouTube Studio "manager" cannot authorise apps); Dubai FinTech Summit is connected with dubaifintechsummit@gmail.com. Scopes: youtube.upload, youtube.readonly, youtube.force-ssl (playlists + privacy changes), userinfo.email. Until the audit passes, YouTube keeps API uploads PRIVATE and review links use the EventPilot review page.',
    rotate: 'OAuth client: create a new client, paste id + secret again in Global Integrations, then reconnect every channel. A channel: Disconnect in Global Integrations (revokes at Google), connect again.',
    mode: 'old-stays',
    note: 'Needs the YouTube Data API v3 enabled, and redirect URIs https://eventpilot.tresconglobal.com/api/admin/youtube/callback + http://localhost:3000/api/admin/youtube/callback. While the consent screen is in Testing mode, refresh tokens expire after 7 days and only listed test users can connect — publish the app (Google verification for the youtube.upload scope) for permanent connections. API quota: an upload costs 1,600 of the default 10,000 units/day (~6 uploads/day) until a quota extension is approved.',
  },
  {
    id: 'hubspot-social', platform: 'HubSpot — Social publishing (MCP connector "EventPilot Publisher")', group: 'CRM, social & marketing',
    what: 'Posts, schedules and analytics for every social channel go through HubSpot Social (replaces Postiz). The connector client ID/secret are pasted at Admin → Settings → Global Integrations (stored encrypted in the DB, no env var); each poster (marketing manager / producer) connects their own HubSpot account once and their encrypted refresh token is kept in hubspot_social_connections. HubSpot posts as the person who connected.',
    vars: [], stores: ['database'],
    consoleUrl: 'https://app.hubspot.com/mcp-connectors/2953901/app/67003303',
    login: 'HubSpot portal 2953901 → Development → MCP Connectors → "EventPilot Publisher" (app 67003303), created 2026-12-15 under md@tresconglobal.com. Redirect URLs registered there must include https://eventpilot.tresconglobal.com/api/integrations/hubspot-social/callback (+ http://localhost:3000/api/integrations/hubspot-social/callback for local testing).',
    rotate: 'Rotate the client secret on the connector page, paste id + secret again in Global Integrations. Each poster\'s sign-in survives a secret change only if HubSpot allows it — otherwise they click Reconnect HubSpot.',
    mode: 'old-stays',
    note: 'HubSpot refuses unattended (client_credentials) sign-in, so a lapsed sign-in shows "Reconnect HubSpot" instead of failing silently.',
  },
  {
    id: 'apollo', platform: 'Apollo', group: 'CRM, social & marketing',
    what: 'Smart Data contact enrichment (data-worker and web service).',
    vars: ['APOLLO_API_KEY'], stores: ['railway'],
    alsoSet: 'Both the web service and the data-worker service',
    consoleUrl: 'https://app.apollo.io/#/settings/integrations/api',
    login: 'confirm',
    rotate: 'Create a new key in the console, replace the variable on both Railway services, then delete the old key.',
    mode: 'old-stays',
    note: 'Create a key named "eventpilot". Leave the three older keys until the old apps are retired.',
  },
  {
    id: 'lusha', platform: 'Lusha', group: 'CRM, social & marketing',
    what: 'Smart Data contact enrichment (data-worker and web service).',
    vars: ['LUSHA_API_KEY'], stores: ['railway'],
    alsoSet: 'Both the web service and the data-worker service',
    consoleUrl: 'https://dashboard.lusha.com/',
    login: 'confirm',
    rotate: 'Create a new key in the console, replace the variable on both Railway services, then delete the old key.',
    mode: 'old-stays',
    note: 'V3 API only.',
  },
  {
    id: 'millionverifier', platform: 'MillionVerifier', group: 'CRM, social & marketing',
    what: 'Smart Data contact enrichment (data-worker and web service).',
    vars: ['MILLION_VERIFIER_API_KEY'], stores: ['railway'],
    alsoSet: 'Both the web service and the data-worker service',
    consoleUrl: 'https://app.millionverifier.com/api',
    login: 'confirm',
    rotate: 'Create a new key in the console, replace the variable on both Railway services, then delete the old key.',
    mode: 'old-stays',
    note: 'First email check.',
  },
  {
    id: 'zerobounce', platform: 'ZeroBounce', group: 'CRM, social & marketing',
    what: 'Smart Data contact enrichment (data-worker and web service).',
    vars: ['ZEROBOUNCE_API_KEY'], stores: ['railway'],
    alsoSet: 'Both the web service and the data-worker service',
    consoleUrl: 'https://www.zerobounce.net/members/API',
    login: 'confirm',
    rotate: 'Create a new key in the console, replace the variable on both Railway services, then delete the old key.',
    mode: 'old-stays',
    note: 'Second email check.',
  },
  {
    id: 'hubspot-crm', platform: 'HubSpot — CRM Sync service key', group: 'CRM, social & marketing',
    what: 'Speaker/sponsor sync to HubSpot (service key "EventPilot CRM Sync"). Smart Data also edits dropdown values, and creates or renames fields from its Field mapping page, which needs crm.schemas.contacts.write and crm.schemas.companies.write. Can ALSO be pasted at Admin → Settings → Global Integrations (stored encrypted in the DB).',
    vars: ['HUBSPOT_CRM_SERVICE_KEY'], stores: ['railway', 'database'],
    consoleUrl: 'https://app.hubspot.com/service-keys/2953901',
    login: 'confirm',
    rotate: 'Service key → Rotate → "expire this key later" (7 days grace).',
    mode: 'old-stays',
  },
  {
    id: 'signals-cloudflare-trescon', platform: 'Cloudflare: Signals redirect token (Trescon account)', group: 'Hosting & database',
    what: 'Scoped Cloudflare API token (Zone: Read + Single Redirects: Edit only, no DNS) that lets Signals add a www to main-address redirect when a Search Console notice calls for it. Stored encrypted in the database (global_integration_secrets), pasted at Signals > Settings > Action access.',
    vars: [], stores: ['database'],
    consoleUrl: 'https://dash.cloudflare.com/profile/api-tokens',
    login: 'md@tresconglobal.com',
    rotate: 'Cloudflare > My Profile > API Tokens > roll the token, then paste the new value at Signals > Settings > Action access.',
    mode: 'old-stays',
  },
  {
    id: 'websites-cloudflare-pages', platform: 'Cloudflare: Pages read token (Websites > Post-event)', group: 'Hosting & database',
    what: 'Scoped Cloudflare API token (Cloudflare Pages: Read only, Trescon account). EventPilot uses it to find the permanent address of the website version that is live, when a finished edition is archived, and from which GitHub repository a website is published (Websites > Code access). It cannot change or publish anything. Stored encrypted in the database (global_integration_secrets), pasted at Websites > Post-event.',
    vars: [], stores: ['database'],
    consoleUrl: 'https://dash.cloudflare.com/profile/api-tokens',
    login: 'md@tresconglobal.com',
    rotate: 'Cloudflare > My Profile > API Tokens > roll the token, then paste the new value at Websites > Post-event.',
    mode: 'old-stays',
  },
  {
    id: 'website-code', platform: 'Cloudflare Worker: website code access', group: 'Source control & CI',
    what: 'Opens the small Worker that shows who may edit the code of a World AI Show website in GitHub, and gives or takes the access of the shared marketing account (Websites > Code access). The key for GitHub itself is only in that Worker, never in EventPilot. Stored encrypted in the database, pasted on this page.',
    vars: ['WEBSITE_CODE_KEY'], stores: ['database'],
    alsoSet: 'The same value is a secret of the Worker',
    consoleUrl: 'https://dash.cloudflare.com/?to=/:account/workers/services/view/website-code-access/production/settings',
    login: 'md@tresconglobal.com',
    rotate: 'Make a new long random value, save it as the secret of the Worker, then paste the same value here.',
    mode: 'must-match',
  },
  {
    id: 'github-app-website-code', platform: 'GitHub App: website code access (Trescon)', group: 'Source control & CI',
    what: 'Lets the Cloudflare Worker website-code-access see who has access to the code of the websites. Read only: Administration, Members and Metadata. Its private key is only in that Worker, never in EventPilot.',
    vars: [], stores: ['external'],
    consoleUrl: 'https://github.com/organizations/Trescon-Events/settings/apps/eventpilot-website-code/key_pairs',
    login: 'GitHub account tresconevents',
    rotate: 'Key pairs > New key. Save the whole file as the secret GITHUB_PRIVATE_KEY of the Worker, check Websites > Code access, then delete the old key in GitHub and the downloaded file.',
    mode: 'old-stays',
  },
  {
    id: 'signals-cloudflare-difc', platform: 'Cloudflare: Signals redirect token (DIFC IH Events account)', group: 'Hosting & database',
    what: 'Same scoped redirect-only token as above, created on the DIFC IH Events Cloudflare account for DIFC-owned sites such as dubaifintechsummit.com. Stored encrypted in the database, pasted at Signals > Settings > Action access.',
    vars: [], stores: ['database'],
    consoleUrl: 'https://dash.cloudflare.com/profile/api-tokens',
    login: 'md@tresconglobal.com',
    rotate: 'Cloudflare > My Profile > API Tokens > roll the token, then paste the new value at Signals > Settings > Action access.',
    mode: 'old-stays',
  },
  {
    id: 'signals-github-trescon', platform: 'GitHub: Signals fix token (Trescon-Events org)', group: 'Hosting & database',
    what: 'Fine-grained GitHub token (Contents + Pull requests: read and write, resource owner Trescon-Events, all repositories) that lets Signals fix one canonical tag on a managed site through a pull request, then merge it when checks pass. Stored encrypted in the database (global_integration_secrets), pasted at Signals > Settings > Action access. Only repos mapped to a managed domain are ever touched.',
    vars: [], stores: ['database'],
    consoleUrl: 'https://github.com/settings/personal-access-tokens',
    login: 'md@tresconglobal.com',
    rotate: 'GitHub > Settings > Developer settings > Fine-grained tokens > regenerate, then paste the new value at Signals > Settings > Action access.',
    mode: 'old-stays',
  },
  {
    id: 'dfs-summary-ms-secret', platform: 'Microsoft Entra: DFS daily summary mailer client secret', group: 'Sign-in & email',
    what: 'Client secret of the Entra app "DFS daily summary mailer". The dfs-daily-summary Worker (DIFC Cloudflare account) uses it to send the daily summary and its failure alert as noreply@tresconglobal.com via Microsoft Graph. When it expires, both fail silently.',
    vars: ['MS_CLIENT_SECRET (Worker secret)'], stores: ['external'],
    consoleUrl: 'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade',
    login: 'md@tresconglobal.com (Trescon Microsoft tenant)',
    rotate: 'Entra > App registrations > DFS daily summary mailer > Certificates & secrets > new secret; then `wrangler secret put MS_CLIENT_SECRET` for the dfs-daily-summary Worker; test from the admin page; then delete the old secret.',
    mode: 'old-stays',
  },
  {
    id: 'dfs-summary-cf-token', platform: 'Cloudflare: dfs-daily-summary-app API token (DIFC account)', group: 'Hosting & database',
    what: 'API token (Workers, KV, Access) for the dfs-daily-summary Worker in the DIFC Cloudflare account. Expires after one year.',
    vars: [], stores: ['external'],
    consoleUrl: 'https://dash.cloudflare.com/profile/api-tokens',
    login: 'DIFC IH Events Cloudflare account',
    rotate: 'Cloudflare > My Profile > API Tokens > roll or recreate dfs-daily-summary-app, then update wherever it is used.',
    mode: 'old-stays',
  },
  {
    id: 'signals-github-difc', platform: 'GitHub: Signals fix token (DIFC-Innovation-Hub-Events org)', group: 'Hosting & database',
    what: 'Same scoped token as above, with resource owner DIFC-Innovation-Hub-Events, for DIFC-owned sites such as dubaifintechsummit.com. Kept separate from the Trescon token on purpose.',
    vars: [], stores: ['database'],
    consoleUrl: 'https://github.com/settings/personal-access-tokens',
    login: 'md@tresconglobal.com',
    rotate: 'GitHub > Settings > Developer settings > Fine-grained tokens > regenerate, then paste the new value at Signals > Settings > Action access.',
    mode: 'old-stays',
  },
  {
    id: 'hubspot-dfs-summary', platform: 'HubSpot — DFS daily summary read-only key', group: 'CRM, social & marketing',
    what: 'Read-only HubSpot service key ("DFS daily summary (read only)": contacts read, contact schema read, lists read) used by Website Admin > Daily summary. The portal is shared with Magure, so every query is limited to DFS-tagged contacts. Saved ENCRYPTED in the database from the Daily summary tab (Global Integration Secret hubspot_dfs_summary_key); HUBSPOT_DFS_SUMMARY_KEY is only a local-dev fallback.',
    vars: ['HUBSPOT_DFS_SUMMARY_KEY'], stores: ['database'],
    consoleUrl: 'https://app.hubspot.com/service-keys/2953901',
    login: 'confirm',
    rotate: 'Service key → Rotate → "expire this key later", then paste the new value in Website Admin > Daily summary > HubSpot key.',
    mode: 'old-stays',
  },
  {
    id: 'hubspot-forms', platform: 'HubSpot — Forms service key', group: 'CRM, social & marketing',
    what: 'Forms integration (service key "EventPilot-Forms"). Also read by Websites > a website > Forms (names of all forms and who is notified; reading only).',
    vars: ['HUBSPOT_API_KEY', 'HUBSPOT_PORTAL_ID'], stores: ['railway'],
    consoleUrl: 'https://app.hubspot.com/service-keys/2953901',
    login: 'confirm',
    rotate: 'Service key → Rotate → "expire this key later".',
    mode: 'old-stays',
  },
  {
    id: 'hubspot-webhook', platform: 'HubSpot form-submission webhook', group: 'CRM, social & marketing',
    what: 'Password HubSpot\'s workflows send to /api/public/hubspot/submissions. All 8 connected speaker forms share ONE portal-wide HubSpot secret named EVENTPILOT_WEBHOOK_TOKEN that holds the text "Bearer <HUBSPOT_WEBHOOK_SECRET>".',
    vars: ['HUBSPOT_WEBHOOK_SECRET'], stores: ['railway', 'external'],
    alsoSet: 'HubSpot secret EVENTPILOT_WEBHOOK_TOKEN = "Bearer " + the Railway value. Edit it once: open any EventPilot workflow → Send a webhook → API key dropdown → Manage secrets → pencil. All workflows update at once.',
    consoleUrl: 'https://app.hubspot.com/workflows/2953901/platform/flow/1893915960/edit/actions/1/webhook',
    login: 'confirm',
    rotate: 'Set the new value in Railway and deploy. Then copy it from Railway\'s copy icon (NOT from a note: pbcopy adds a hidden newline that breaks the match) and paste after "Bearer " in the HubSpot secret. Test: submit a fresh fake contact on a connected form; it must appear as New Submission in the Stakeholder Hub.',
    mode: 'must-match',
    note: 'The "Set Up Automatic Sync" button only shows when no workflow exists, so it cannot rewrite the header — edit the HubSpot secret instead. Verified working 22 Oct 2026.',
  },

  /* ── Source control & CI ──────────────────────────────────────────── */
  {
    id: 'github-buildlog', platform: 'GitHub — Build Log read token', group: 'Source control & CI',
    what: 'Read-only token the Build Log uses to list commits.',
    vars: ['GITHUB_TOKEN'], stores: ['railway'],
    consoleUrl: 'https://github.com/settings/personal-access-tokens',
    login: 'Madhu\'s GitHub account (owner of the fine-grained tokens; org Trescon-Events)',
    rotate: 'Fine-grained token: Trescon-Events / eventpilot only, Contents read-only, 90 days.',
    mode: 'old-stays',
  },
  {
    id: 'github-approver', platform: 'GitHub — PR approver token', group: 'Source control & CI',
    what: 'Acts as the reviewer on the PR Approvals page.',
    vars: ['GITHUB_APPROVER_TOKEN'], stores: ['railway'],
    consoleUrl: 'https://github.com/settings/personal-access-tokens/new',
    login: 'Madhu\'s GitHub account',
    rotate: 'Fine-grained token: Trescon-Events / eventpilot only, Pull requests read+write, Contents read-only, 90 days.',
    mode: 'old-stays',
  },
  {
    id: 'github-pr-webhook', platform: 'GitHub — PR safety webhook', group: 'Cron & webhooks',
    what: 'Bearer password the GitHub Action sends to /api/webhooks/github-pr.',
    vars: ['GITHUB_PR_WEBHOOK_SECRET'], stores: ['railway', 'github-actions'],
    alsoSet: 'GitHub Actions secret PR_WEBHOOK_SECRET (repo Trescon-Events/eventpilot)',
    consoleUrl: 'https://github.com/Trescon-Events/eventpilot/settings/secrets/actions',
    login: 'Madhu\'s GitHub account (org owner)',
    rotate: 'Random value (openssl rand -hex 32) in BOTH places.',
    mode: 'must-match',
  },

  /* ── Cron & webhooks ──────────────────────────────────────────────── */
  {
    id: 'cron-secret', platform: 'Cron secret (timed jobs)', group: 'Cron & webhooks',
    what: 'The password every timed job uses to call EventPilot: the jobs in GitHub Actions and those of the Cloudflare Worker eventpilot-timer (emails, task reminders, HubSpot pulls, access removal and more).',
    vars: ['CRON_SECRET'], stores: ['railway', 'github-actions', 'external'],
    alsoSet: 'GitHub Actions secret CRON_SECRET, and the secret CRON_SECRET of the Cloudflare Worker eventpilot-timer (Trescon account)',
    consoleUrl: 'https://github.com/Trescon-Events/eventpilot/settings/secrets/actions',
    login: 'Madhu\'s GitHub account (org owner)',
    rotate: 'Random value → Railway first; right AFTER the deploy goes live, update the GitHub secret and the secret of the Worker eventpilot-timer. Until all three match, the timed jobs fail.',
    mode: 'must-match',
  },
  {
    id: 'kb-intel-cron', platform: 'KB Intel weekly job (cron-job.org)', group: 'Cron & webhooks',
    what: 'Bearer secret the weekly cron-job.org call uses for /api/kb/intel/run.',
    vars: ['KB_INTEL_CRON_SECRET'], stores: ['railway', 'external'],
    alsoSet: 'The cron-job.org job\'s Authorization header',
    consoleUrl: 'https://console.cron-job.org/jobs',
    login: 'confirm',
    rotate: 'Random value → Railway; after the deploy, update the cron-job.org header.',
    mode: 'must-match',
  },
  {
    id: 'teams-alerts', platform: 'Microsoft Teams — task alerts webhook', group: 'Cron & webhooks',
    what: 'Overdue-task alerts into a Teams channel. The URL itself is the secret. Without it the cron runs in dry-run mode.',
    vars: ['TEAMS_TASK_ALERTS_WEBHOOK_URL'], stores: ['railway'],
    consoleUrl: 'https://teams.microsoft.com',
    login: 'md@tresconglobal.com (confirm)',
    rotate: 'Recreate the channel workflow/webhook in Teams and paste the new URL.',
    mode: 'old-dies',
  },

  /* ── Other systems ────────────────────────────────────────────────── */
  {
    id: 'staff-portal', platform: 'Staff Portal (Lovable) sync', group: 'Other systems',
    what: 'Shared key between EventPilot and the Staff Portal sync endpoint. The portal reads it as SYNC_API_KEY.',
    vars: ['STAFF_PORTAL_SYNC_KEY', 'STAFF_PORTAL_SYNC_URL'], stores: ['railway', 'external'],
    alsoSet: 'Lovable Staff Portal → Project Settings → Secrets → SYNC_API_KEY (takes effect instantly, single key — no overlap)',
    consoleUrl: 'https://lovable.dev/projects/8ffd1f71-7b8b-4f5f-a88b-789e8de373af',
    login: 'md@tresconglobal.com',
    rotate: 'Random value → Railway; the moment the deploy is live, update SYNC_API_KEY in Lovable. Mismatch = 401s and a possible rate-limit lockout.',
    mode: 'must-match',
  },
  {
    id: 'hrms-supabase', platform: 'Staff Portal (HRMS) database login', group: 'Other systems',
    what: 'EventPilot signs in to the HRMS Supabase project as an admin user (anon key is public by design).',
    vars: ['HRMS_SUPABASE_URL', 'HRMS_SUPABASE_ANON_KEY', 'HRMS_ADMIN_EMAIL', 'HRMS_ADMIN_PASSWORD'], stores: ['railway'],
    consoleUrl: 'https://supabase.com/dashboard/project/smdqljhuwcnfhzezrlbg',
    login: 'confirm',
    rotate: 'Change the admin user\'s password in the Staff Portal, then set HRMS_ADMIN_PASSWORD in Railway. The anon key needs no rotation.',
    mode: 'must-match',
  },
  {
    id: 'konfhub', platform: 'KonfHub (per event)', group: 'Event platforms',
    what: 'Client ID/secret per KonfHub event (DFFW umbrella, BSS, DFWS, AI InfraNext, WAIS Malaysia). Stored in the database (event_websites), not Railway.',
    vars: [], stores: ['database'],
    consoleUrl: 'https://dashboard.konfhub.com',
    login: 'confirm',
    rotate: 'KonfHub offers NO way to change the keys. Protect by keeping the Supabase service-role key secret (rotate that instead).',
    mode: 'none',
  },
]

/** Env vars the CI check ignores because they are not secrets, with the reason. */
export const NOT_SECRET_VARS: Record<string, string> = {
  GITHUB_REPOSITORY: 'public repo name set by GitHub Actions',
  WEBSITE_CODE_URL: 'address of the website code Worker, only set for tests on a computer',
  WEBSITE_CODE_GIVE: 'switch for giving access to website code, only set for tests on a computer',
  RAILWAY_GIT_COMMIT_SHA: 'public commit id set by Railway',
}

/** Vars removed from the platform — listed so nobody re-adds them by accident. */
export const RETIRED_VARS: Record<string, string> = {
  POSTIZ_API_KEY: 'Postiz replaced by HubSpot Social publishing (Dec 2026). Delete from Railway, and cancel the Postiz subscription.',
  POSTIZ_API_URL: 'Postiz replaced by HubSpot Social publishing (Dec 2026). Delete from Railway.',
  SUPER_ADMIN_PASSWORD: 'Password sign-in removed 22 Oct 2026 — Microsoft SSO only. Delete from Railway.',
  STAFF_DEFAULT_PASSWORD: 'Password sign-in removed 22 Oct 2026. Delete from Railway.',
  SMARTDATA_URL: 'Smart Data module removed 22 Oct 2026. Delete from Railway.',
  SMARTDATA_ANON_KEY: 'Smart Data module removed 22 Oct 2026. Delete from Railway.',
  SMARTDATA_SERVICE_ROLE_KEY: 'Smart Data module removed 22 Oct 2026. Delete from Railway.',
  SMARTDATA_DB_PASSWORD: 'Smart Data module removed 22 Oct 2026. Delete from Railway.',
  LOVABLE_SD_URL: 'Smart Data module removed 22 Oct 2026. Delete from Railway.',
  LOVABLE_SD_ANON_KEY: 'Smart Data module removed 22 Oct 2026. Delete from Railway.',
  GOOGLE_CLIENT_ID: 'Unused OAuth client from an orphaned project. Delete from Railway.',
  GOOGLE_CLIENT_SECRET: 'Unused. Delete from Railway.',
  GOOGLE_ORG_CLIENT_ID: 'Unused. Delete from Railway.',
  GOOGLE_ORG_CLIENT_SECRET: 'Unused. Delete from Railway.',
  NEXT_PUBLIC_ADMIN_CODE: 'Retired shared admin code. Delete from Railway.',
}
