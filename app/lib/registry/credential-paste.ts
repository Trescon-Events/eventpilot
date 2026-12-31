/* Where the NEW value of a credential goes (and where to get it), so renewal is two clicks on Keys & Credentials: "Get a new one" (consoleUrl) and
   "Paste it here". Links only, never secrets. A credential not listed here falls back to its storage (Railway variables / GitHub Actions secrets). */
import type { Credential } from './credentials'

export interface PasteTarget { label: string; url: string; note?: string }

const RAILWAY = 'https://railway.com/project/26f95192-091d-48d0-a4f9-f8cc4549b8a4'
const GH_SECRETS = 'https://github.com/Trescon-Events/eventpilot/settings/secrets/actions'
const SIGNALS = '/admin/signals/settings'
const DOMAINS = '/admin/domains/all'
const DOMAINS_SETTINGS = '/admin/domains/settings'
const INTEGRATIONS = '/admin/settings/integrations'

export const PASTE_OVERRIDES: Record<string, PasteTarget[]> = {
  'signals-github-trescon': [{ label: 'Signals > Settings > Action access (GitHub)', url: SIGNALS }],
  'signals-github-difc': [{ label: 'Signals > Settings > Action access (GitHub)', url: SIGNALS }],
  'signals-cloudflare-trescon': [{ label: 'Signals > Settings > Action access (Cloudflare)', url: SIGNALS }],
  'signals-cloudflare-difc': [{ label: 'Signals > Settings > Action access (Cloudflare)', url: SIGNALS }],
  godaddy: [{ label: 'Domains > All domains (Replace token)', url: DOMAINS }],
  'godaddy-write': [{ label: 'Domains > All domains (Replace token)', url: DOMAINS }],
  'cloudflare-dns': [{ label: 'Domains > DNS fixes (Replace token)', url: '/admin/domains/dns-fixes' }],
  'microsoft-graph-domains': [{ label: 'Domains > Settings > Microsoft 365 (Replace)', url: DOMAINS_SETTINGS }],
  'google-postmaster': [{ label: 'Domains > Settings > Google (Save)', url: DOMAINS_SETTINGS }],
  mailivery: [{ label: 'Marketing > Email Senders (Replace key)', url: '/admin/marketing/email-senders' }],
  'youtube-oauth': [{ label: 'Global Integrations (YouTube)', url: INTEGRATIONS }],
  'hubspot-social': [{ label: 'Global Integrations (HubSpot)', url: INTEGRATIONS }],
  'hubspot-dfs-summary': [{ label: 'Website Admin > the DFS site > Daily summary', url: '/admin/websites' }],
  'websites-cloudflare-pages': [{ label: 'Websites > Post-event', url: '/admin/websites/post-event' }],
  'google-ads-reporting': [{ label: 'Website Admin > Ads & campaigns', url: '/admin/websites' }],
  'dfs-summary-ms-secret': [{ label: 'Cloudflare (DIFC account) > Workers > dfs-daily-summary > Settings > Variables and secrets (MS_CLIENT_SECRET)', url: 'https://dash.cloudflare.com/?to=/:account/workers/services/view/dfs-daily-summary/production/settings' }],
  'dfs-summary-cf-token': [{ label: 'Wherever the token is used (Wrangler login / CI). Renewing = roll the token in Cloudflare', url: 'https://dash.cloudflare.com/profile/api-tokens' }],
  'hubspot-webhook': [{ label: 'Railway variables', url: RAILWAY }, { label: 'HubSpot secret EVENTPILOT_WEBHOOK_TOKEN', url: 'https://app.hubspot.com/' }],
  konfhub: [],
}

export function pasteTargets(c: Credential): PasteTarget[] {
  if (PASTE_OVERRIDES[c.id]) return PASTE_OVERRIDES[c.id]
  const out: PasteTarget[] = []
  if (c.stores.includes('railway')) out.push({ label: 'Railway variables' + (c.vars.length ? ` (${c.vars.join(', ')})` : ''), url: RAILWAY, note: 'Open the EventPilot service > Variables, paste, then deploy.' })
  if (c.stores.includes('github-actions')) out.push({ label: 'GitHub Actions secrets', url: GH_SECRETS })
  if (c.stores.includes('database') && out.length === 0) out.push({ label: 'Global Integrations', url: INTEGRATIONS })
  return out
}
