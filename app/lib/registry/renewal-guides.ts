/* Step-by-step renewal guides (2026-12-27) for the Renew wizard on Keys & Credentials. Short, copy-pastable lines only; names, settings and links,
   never secrets. A credential with no entry here gets a generic guide built from its registry fields (see guideFor). */
import type { Credential } from './credentials'
import { pasteTargets } from './credential-paste'
import { managedKey } from '@/app/lib/integrations/managed-keys'

/** show = only to read: copying it would replace what was just copied. */
export type CopyItem = { label?: string; value: string; show?: boolean }
export type PasteStep =
  | { kind: 'managed' }
  | { kind: 'signals-gh'; account: 'trescon' | 'difc' }
  | { kind: 'signals-cf'; account: 'trescon' | 'difc' }
  | { kind: 'link'; url: string; label: string; how: string; copy?: CopyItem[] }
export interface Guide {
  create: { where: string; copy: CopyItem[]; choose: string[] }
  paste: PasteStep
  expiry: { mode: 'auto'; platform: string } | { mode: 'manual'; hint: string }
  finish?: string[]
}

const NO_EXPIRY_HINT = 'On the same page, the key is listed with its expiry date. Type that date below. If it says never expires, tick the box.'

const G: Record<string, Guide> = {
  'signals-github-trescon': {
    create: { where: 'GitHub > Settings > Developer settings > Fine-grained tokens > Generate new token', copy: [{ label: 'Token name', value: 'EventPilot Signals fix (Trescon)' }],
      choose: ['Resource owner: Trescon-Events', 'Expiration: Custom, the latest date GitHub allows (about 1 year)', 'Repository access: All repositories', 'Permissions > Repositories > Contents: Read and write', 'Permissions > Repositories > Pull requests: Read and write', 'Then click Generate token and copy it'] },
    paste: { kind: 'signals-gh', account: 'trescon' }, expiry: { mode: 'auto', platform: 'GitHub' } },
  'signals-github-difc': {
    create: { where: 'GitHub > Settings > Developer settings > Fine-grained tokens > Generate new token', copy: [{ label: 'Token name', value: 'EventPilot Signals fix (DIFC)' }],
      choose: ['Resource owner: DIFC-Innovation-Hub-Events', 'Expiration: Custom, the latest date GitHub allows (about 1 year)', 'Repository access: All repositories', 'Permissions > Repositories > Contents: Read and write', 'Permissions > Repositories > Pull requests: Read and write', 'Then click Generate token and copy it'] },
    paste: { kind: 'signals-gh', account: 'difc' }, expiry: { mode: 'auto', platform: 'GitHub' } },
  'signals-cloudflare-trescon': {
    create: { where: 'Cloudflare (Trescon account) > My Profile > API Tokens > Create Token > Create Custom Token', copy: [{ label: 'Token name', value: 'EventPilot Signals redirects (Trescon)' }],
      choose: ['Permissions: Zone > Zone > Read', 'Permissions: Zone > Single Redirect > Edit', 'Zone Resources: Include > All zones from the Trescon account', 'No DNS permission', 'Then Continue > Create Token and copy it'] },
    paste: { kind: 'signals-cf', account: 'trescon' }, expiry: { mode: 'auto', platform: 'Cloudflare' } },
  'signals-cloudflare-difc': {
    create: { where: 'Cloudflare (DIFC IH Events account) > My Profile > API Tokens > Create Token > Create Custom Token', copy: [{ label: 'Token name', value: 'EventPilot Signals redirects (DIFC)' }],
      choose: ['Permissions: Zone > Zone > Read', 'Permissions: Zone > Single Redirect > Edit', 'Zone Resources: Include > All zones from the DIFC IH Events account', 'No DNS permission', 'Then Continue > Create Token and copy it'] },
    paste: { kind: 'signals-cf', account: 'difc' }, expiry: { mode: 'auto', platform: 'Cloudflare' } },
  godaddy: {
    create: { where: 'GoDaddy developer portal > Personal Access Tokens', copy: [{ label: 'Token name', value: 'EventPilot domains (read)' }],
      choose: ['Permission: domains.domain:read only', 'Expiry: the longest allowed (1 year)', 'Revoke the old token only after the new one works'] },
    paste: { kind: 'link', url: '/admin/domains/all', label: 'Domains > All domains > Replace token', how: 'Open Domains > All domains, find the GoDaddy card, click Replace token and paste.' }, expiry: { mode: 'manual', hint: NO_EXPIRY_HINT } },
  'dfs-summary-cf-token': {
    create: { where: 'Cloudflare (DIFC account) > My Profile > API Tokens', copy: [{ label: 'Token name', value: 'dfs-daily-summary-app' }],
      choose: ['Roll the existing token, or create a new one with the same permissions (Workers, KV, Access)', 'Expiry: 1 year from today', 'Copy the new value'] },
    paste: { kind: 'link', url: 'https://dash.cloudflare.com/profile/api-tokens', label: 'Wherever the token is used (Wrangler login or CI)', how: 'Update the new value everywhere the old token is used, then check the daily summary still sends.' }, expiry: { mode: 'manual', hint: NO_EXPIRY_HINT } },
  'dfs-summary-ms-secret': {
    create: { where: 'Entra > App registrations > DFS daily summary mailer > Certificates & secrets > New client secret', copy: [{ label: 'Description', value: 'dfs-daily-summary Worker' }],
      choose: ['Expires: 24 months (the maximum)', 'Click Add, then copy the VALUE column (not the Secret ID)'] },
    paste: { kind: 'link', url: 'https://dash.cloudflare.com/?to=/:account/workers/services/view/dfs-daily-summary/production/settings', label: 'Cloudflare (DIFC) > Worker dfs-daily-summary > Variables and secrets', how: 'Edit the secret MS_CLIENT_SECRET and paste the new value, then deploy.', copy: [{ label: 'Secret name', value: 'MS_CLIENT_SECRET' }] },
    expiry: { mode: 'manual', hint: 'The expiry date is shown in the Entra secrets table next to the new secret. Type it below.' }, finish: ['Test the daily summary from the Website Admin page', 'Then delete the OLD secret in Entra'] },
  'github-app-website-code': {
    create: { where: 'GitHub > Trescon-Events > Settings > GitHub Apps > eventpilot-website-code > Credentials > Key pairs', copy: [],
      choose: ['Click New key. A file ending in .pem is downloaded.', 'Don’t delete the old key yet.', 'In Terminal on a Mac, run the line of the next step. It copies the content of the file and shows nothing.'] },
    paste: { kind: 'link', url: 'https://dash.cloudflare.com/?to=/:account/workers/services/view/website-code-access/production/settings', label: 'Cloudflare (Trescon) > website-code-access > Variables and secrets', how: 'Replace the secret GITHUB_PRIVATE_KEY with the content of the file and deploy.', copy: [{ label: 'Copies the newest file', value: 'pbcopy < "$(ls -t ~/Downloads/eventpilot-website-code*.pem | head -1)"' }, { label: 'Secret name', value: 'GITHUB_PRIVATE_KEY', show: true }] },
    expiry: { mode: 'manual', hint: 'A key of a GitHub App does not expire. Tick the box.' }, finish: ['Open Websites > a World AI Show website > Code access. It has to show the accounts.', 'Only then delete the old key in GitHub, and the downloaded file.'] },
  'microsoft-graph-domains': {
    create: { where: 'Entra > App registrations > EventPilot domains > Certificates & secrets > New client secret', copy: [{ label: 'Description', value: 'EventPilot domains' }], choose: ['Expires: 24 months (the maximum)', 'Click Add, then copy the VALUE column (not the Secret ID)'] },
    paste: { kind: 'link', url: '/admin/domains/settings', label: 'Domains > Settings > Microsoft 365 > Replace', how: 'Open Domains > Settings, find the Microsoft 365 card, click Replace and paste.' },
    expiry: { mode: 'manual', hint: 'The expiry date is shown in the Entra secrets table next to the new secret. Type it below.' }, finish: ['Check Domains still connects', 'Then delete the OLD secret in Entra'] },
}

const API_KEY_HOWTO: Record<string, { where: string; choose: string[]; copy?: CopyItem[] }> = {
  gemini: { where: 'Google AI Studio > Get API key > Create API key', choose: ['Pick the same Google Cloud project as the old key', 'Copy the key'] },
  openai: { where: 'OpenAI platform > API keys > Create new secret key', choose: ['Permissions: All (or the same as the old key)', 'Copy the key (shown once)'] },
  resend: { where: 'Resend > API Keys > Create API Key', choose: ['Permission: Sending access', 'Domain: eventpilot.tresconglobal.com', 'Copy the key (shown once)'] },
  firecrawl: { where: 'Firecrawl > API Keys', choose: ['Create or roll the key', 'Copy the key'] },
  serper: { where: 'Serper > API keys', choose: ['Create a new key', 'Copy the key'] },
  photoroom: { where: 'PhotoRoom > API dashboard > API keys', choose: ['Create a new key', 'Copy the key'] },
  cloudconvert: { where: 'CloudConvert > Dashboard > API > API v2 Keys > Create API Key', choose: ['Scopes: the same as the old key (task.read, task.write)', 'Copy the key (shown once)'] },
  fal: { where: 'fal.ai > Dashboard > Keys > Add key', choose: ['Scope: API', 'Copy the key (shown once)'] },
  'website-code': { where: 'Cloudflare (Trescon account) > Workers & Pages > website-code-access > Settings > Variables and secrets',
    copy: [{ label: 'Makes and copies a new value (Terminal on a Mac)', value: "openssl rand -hex 32 | tr -d '\\n' | pbcopy" }, { label: 'Secret name', value: 'WEBSITE_CODE_KEY', show: true }],
    choose: ['Run the line above. It copies the new value and shows nothing.', 'In Cloudflare, paste it as the new value of the secret and deploy.', 'Copy nothing else, then click Next and paste the same value here.'] },
  audo: { where: 'Audo AI > Keys', choose: ['Create a new key', 'Copy the key'] },
}

export function guideFor(c: Credential): Guide {
  if (G[c.id]) return G[c.id]
  const k = managedKey(c.id)
  if (k) {
    const h = API_KEY_HOWTO[c.id]
    return { create: { where: h.where, copy: h.copy ?? [{ label: 'Key name', value: `EventPilot ${k.label}` }], choose: h.choose }, paste: { kind: 'managed' }, expiry: { mode: 'manual', hint: NO_EXPIRY_HINT } }
  }
  const t = pasteTargets(c)[0]
  return {
    create: { where: c.platform, copy: [], choose: [c.rotate] },
    paste: t ? { kind: 'link', url: t.url, label: t.label, how: c.alsoSet ? `Paste it at ${t.label}. Also set in: ${c.alsoSet}` : `Paste it at ${t.label}.` } : { kind: 'link', url: c.consoleUrl, label: c.platform, how: 'There is nothing to paste into EventPilot for this one. Finish the change on the platform.' },
    expiry: { mode: 'manual', hint: NO_EXPIRY_HINT },
  }
}
