import type { TaskStep } from './task-kinds'

/* Domain onboarding: the checklist a new domain goes through. PURE. The wizard stores only the purpose, what was skipped and the manual ticks; every other state is read
   live from the domain, its latest DNS and blocklist checks, its host and its event links, so the checklist can never disagree with reality and re-checks itself. */
export type Purpose = 'main_event' | 'outreach' | 'hubspot_bulk' | 'transactional' | 'reserved'
export const PURPOSES: Record<Purpose, { label: string; description: string; kind: 'main_event' | 'outreach' | 'transactional' | 'other'; audience: 'commercial' | 'delegates' | 'both' | 'none'; tracking: 'sending' | 'portfolio'; role: 'closely' | 'hubspot_bulk' | 'transactional' | null }> = {
  main_event: { label: 'Main event website', description: 'The public site of an event; it may also carry some mail.', kind: 'main_event', audience: 'none', tracking: 'sending', role: null },
  outreach: { label: 'Outreach sending', description: 'Mailboxes in our Microsoft 365 outreach tenant, warmed up, for cold and campaign email.', kind: 'outreach', audience: 'both', tracking: 'sending', role: 'closely' },
  hubspot_bulk: { label: 'Bulk campaigns through HubSpot', description: 'Marketing email sent from HubSpot on this domain.', kind: 'main_event', audience: 'commercial', tracking: 'sending', role: 'hubspot_bulk' },
  transactional: { label: 'Transactional mail', description: 'System emails (confirmations, notices) through a mail service.', kind: 'transactional', audience: 'none', tracking: 'sending', role: 'transactional' },
  reserved: { label: 'Reserved name only', description: 'Held so nobody else takes it. Only expiry and cost are tracked.', kind: 'other', audience: 'none', tracking: 'portfolio', role: null },
}
export type ItemState = 'done' | 'fixable' | 'todo' | 'waiting' | 'skipped' | 'later'
export type ItemAction = 'purpose' | 'cost' | 'fix' | 'manual' | 'event' | 'mailboxes' | 'none'
export type Item = { key: string; label: string; state: ItemState; detail: string; action: ItemAction; skippable?: boolean; fixKeys?: string[]; steps?: TaskStep[] }
export type FixSummary = { key: string; label: string; lines: string[]; auto: boolean }
export type Facts = {
  purpose: Purpose | null; skipped: Record<string, boolean>; manual: Record<string, boolean>
  expiry: string | null; cost: number | string | null; tenant: boolean; tenantName: string | null
  host: 'godaddy' | 'cloudflare' | 'other'; hostReady: boolean
  dns: { score: number; spfOk: boolean; dmarcPresent: boolean; dmarcStrong: boolean; dkimOk: boolean } | null
  blocklistOk: boolean | null; links: number; eventNames?: string[]; mailboxes: number; fixes: FixSummary[]
  msReady: boolean; google: { ready: boolean; state: 'verified' | 'pending' | 'none' | null }
}
const has = (f: Facts, ...keys: string[]) => f.fixes.filter(x => keys.includes(x.key))

export function checklist(f: Facts): Item[] {
  const items: Item[] = []
  const p = f.purpose
  items.push({ key: 'purpose', label: 'What this domain is for', state: p ? 'done' : 'todo', detail: p ? PURPOSES[p].label : 'Choose one: the rest of the checklist is built from it.', action: 'purpose' })
  items.push({ key: 'registered', label: 'Registration details known', state: f.expiry ? 'done' : 'todo', detail: f.expiry ? `Expires ${f.expiry}. EventPilot keeps this in step with GoDaddy.` : 'No expiry date yet. It is read from GoDaddy at the daily sync, or type it on the domain page.', action: 'none' })
  items.push({ key: 'cost', label: 'Yearly renewal cost and currency', state: f.cost !== null && f.cost !== '' ? 'done' : 'todo', detail: 'Shown in the monthly renewal review so reviewers can weigh it.', action: 'cost' })
  if (!p) return items
  if (p === 'reserved') return items
  const mail = true   // every non-reserved domain should be protected against spoofing, even a website that sends no mail
  items.push({ key: 'dns_access', label: 'EventPilot can edit this domain\'s DNS', state: f.host === 'other' ? 'todo' : f.hostReady ? 'done' : 'todo', detail: f.host === 'other' ? 'DNS is hosted somewhere EventPilot cannot edit. Every DNS change below has to be made there by a person; EventPilot will show the exact record.' : f.hostReady ? `Hosted at ${f.host === 'godaddy' ? 'GoDaddy' : 'Cloudflare'}; the token is saved.` : `Hosted at ${f.host === 'godaddy' ? 'GoDaddy' : 'Cloudflare'} but its token is not saved. Save it in Domains > DNS fixes.`, action: 'none' })
  if (p === 'outreach') items.push({ key: 'tenant', label: 'Domain added to the outreach Microsoft 365 tenant', state: f.tenant ? 'done' : f.msReady && f.hostReady ? 'fixable' : 'todo', detail: f.tenant ? `Found in the ${f.tenantName} tenant (detected automatically).` : f.msReady && f.hostReady ? 'EventPilot can add it to the tenant, publish the ownership record, verify it and set mail routing.' : 'Connect Microsoft in Domains > Settings and EventPilot does this itself. Until then, by hand (EventPilot ticks it once Microsoft shows the domain in the tenant):', action: 'manual', fixKeys: f.msReady && f.hostReady ? ['ms_add_domain'] : [], steps: [
    { title: 'Open the Microsoft 365 admin centre of the outreach tenant', detail: 'Sign in as an admin of the tresconoutreach tenant.', link: 'https://admin.microsoft.com/Adminportal/Home#/Domains' },
    { title: 'Add the domain', detail: 'Settings > Domains > Add domain, type the domain name, choose "Add records for me" is not available for GoDaddy-hosted DNS here, so choose manual: Microsoft shows one TXT record to prove ownership.' },
    { title: 'Add the TXT record it shows', detail: 'Give the record to EventPilot admins (Domains > DNS fixes shows the DNS host) or add it at GoDaddy, then click Verify in Microsoft. Do not let Microsoft change MX or SPF itself: EventPilot sets those.' },
  ] })
  const dnsNote = f.dns ? `DNS score ${f.dns.score}/40.` : 'Not checked yet: the daily check will read it.'
  if (mail) {
    const spf = has(f, 'spf_add_microsoft', 'spf_create')
    items.push({ key: 'spf', label: 'SPF record', state: f.dns?.spfOk && !spf.length ? 'done' : spf.length ? (f.hostReady ? 'fixable' : 'todo') : f.dns ? 'todo' : 'waiting', detail: spf.length ? spf.flatMap(x => x.lines).join(' ') : f.dns?.spfOk ? 'SPF is correct.' : `SPF needs attention. ${dnsNote}`, action: 'fix', fixKeys: spf.map(x => x.key) })
    const dm = has(f, 'dmarc_create'); const dmq = has(f, 'dmarc_quarantine')
    const strongNeeded = p === 'outreach' || p === 'hubspot_bulk' || p === 'transactional'
    const dmOk = f.dns ? (strongNeeded ? f.dns.dmarcStrong : f.dns.dmarcPresent) : false
    items.push({ key: 'dmarc', label: 'DMARC record', state: dm.length ? (f.hostReady ? 'fixable' : 'todo') : dmOk ? 'done' : strongNeeded && dmq.length ? (f.hostReady ? 'fixable' : 'todo') : f.dns ? 'todo' : 'waiting', detail: dm.length ? dm.flatMap(x => x.lines).join(' ') : dmOk ? 'DMARC is in place.' : dmq.length ? dmq[0].lines.join(' ') + ' Check every sender first.' : `DMARC needs attention. ${dnsNote}`, action: 'fix', fixKeys: dm.length ? dm.map(x => x.key) : strongNeeded ? dmq.map(x => x.key) : [] })
  }
  if (p === 'outreach' || (p === 'main_event' && f.tenant)) {
    const dk = has(f, 'dkim_m365')
    items.push({ key: 'dkim_records', label: 'Microsoft DKIM records published', state: f.dns?.dkimOk && !dk.length ? 'done' : dk.length ? (f.hostReady ? 'fixable' : 'todo') : f.tenant ? (f.dns ? 'todo' : 'waiting') : 'waiting', detail: dk.length ? dk.flatMap(x => x.lines).join(' ') : f.dns?.dkimOk ? 'Both DKIM records are published.' : f.tenant ? `DKIM records are missing. ${dnsNote}` : 'Waits for the tenant above.', action: 'fix', fixKeys: dk.map(x => x.key) })
    items.push({ key: 'dkim_signing', label: 'Microsoft DKIM signing switched on', state: f.manual.dkim_signing ? 'done' : f.dns?.dkimOk ? 'todo' : 'waiting', detail: f.manual.dkim_signing ? 'Ticked as done.' : f.dns?.dkimOk ? 'Only a tenant admin can do this; Microsoft does not show the setting from outside. Tick it when done.' : 'Only a tenant admin can do this; Microsoft does not show the setting from outside. EventPilot has not yet seen the DKIM records (it re-checks daily), but if Defender already shows signing Enabled you can tick it now.', action: 'manual', steps: [
      { title: 'Open the Defender portal DKIM page', detail: 'Sign in as an admin of this domain\'s tenant.', link: 'https://security.microsoft.com/dkimv2' },
      { title: 'Select the domain and switch signing ON', detail: '"Sign messages for this domain with DKIM signatures" > Enabled. If Microsoft cannot find the records, wait 15 minutes and retry.' },
    ] })
  }
  if (mail) items.push({ key: 'blocklist', label: 'Not on any blocklist', state: f.blocklistOk === true ? 'done' : f.blocklistOk === false ? 'todo' : 'waiting', detail: f.blocklistOk === false ? 'Listed on a blocklist: do not send from it. See the domain page.' : f.blocklistOk === true ? 'Clear.' : 'Checked daily.', action: 'none' })
  if (p === 'hubspot_bulk') items.push({ key: 'hubspot', label: 'Domain connected as a HubSpot sending domain', state: f.manual.hubspot ? 'done' : 'todo', detail: 'HubSpot gives CNAME records that prove the domain. Tick when HubSpot shows it as verified.', action: 'manual', steps: [
    { title: 'Open HubSpot email sending domains', detail: 'Settings > Website > Domains & URLs > Connect a domain > Email sending domain.', link: 'https://app.hubspot.com/' },
    { title: 'Add the domain and copy the records it shows', detail: 'Add them in DNS (Domains > DNS fixes shows the host). Records HubSpot gives are not created by EventPilot yet.' },
    { title: 'Click Verify in HubSpot', detail: 'Status should read "Connected". Then tick this step.' },
  ] })
  if (p === 'transactional') items.push({ key: 'provider', label: 'Domain verified with the mail service', state: f.manual.provider ? 'done' : 'todo', detail: 'Resend or Amazon SES gives DKIM records to add. Tick when the service shows the domain as verified.', action: 'manual', steps: [
    { title: 'Add the domain in the mail service', detail: 'Resend: Domains > Add domain. SES: Verified identities > Create identity.' },
    { title: 'Add the DNS records it lists', detail: 'In the DNS host of this domain (see DNS access above).' },
    { title: 'Wait for "Verified" and tick this step', detail: 'Usually minutes; up to a day.' },
  ] })
  if (p === 'outreach') items.push({ key: 'mailboxes', label: 'Mailboxes created for this domain', state: f.mailboxes > 0 ? 'done' : f.skipped.mailboxes ? 'skipped' : 'todo', detail: f.mailboxes > 0 ? `${f.mailboxes} mailbox${f.mailboxes > 1 ? 'es' : ''} registered.` : 'Create them in Microsoft 365, then add them under Email Senders > Mailboxes so warm-up is tracked. Skip if not yet.', action: 'mailboxes', skippable: true })
  items.push({ key: 'event', label: 'Linked to an event', state: f.links > 0 ? 'done' : f.skipped.event ? 'skipped' : 'todo', detail: f.links > 0 ? (f.eventNames?.length ? `Linked to ${f.eventNames.join(', ')}. Change it below when the next edition takes over.` : `${f.links} link${f.links > 1 ? 's' : ''}.`) : 'Pick the event this domain serves, or skip if the event is not in EventPilot yet. You can come back any time.', action: 'event', skippable: true })
  if (mail) {
    const g = f.google
    items.push({ key: 'postmaster', label: 'Google Postmaster Tools', state: !g.ready ? 'later' : g.state === 'verified' ? 'done' : f.hostReady ? 'fixable' : 'todo', detail: !g.ready ? 'Connect Google in Domains > Settings and EventPilot adds the domain, publishes the proof and reads its spam rate daily. Not counted until then.' : g.state === 'verified' ? 'Verified. EventPilot reads spam rate, authentication and delivery errors daily (Google shows data only once the domain sends enough mail to Gmail).' : g.state === 'pending' ? 'Added, waiting for Google to see the proof record. Click again in a few minutes.' : 'EventPilot can add it to Postmaster Tools and verify it.', action: 'fix', fixKeys: g.ready && g.state !== 'verified' && f.hostReady ? ['pm_enroll'] : [] })
  }
  return items
}
export function progress(items: Item[]) {
  const counted = items.filter(i => i.state !== 'later')
  const done = counted.filter(i => i.state === 'done' || i.state === 'skipped').length
  return { done, total: counted.length, complete: counted.length > 0 && done === counted.length }
}
/** The fixes "Set everything up" may run in one click: the low-risk ones only. */
export const SETUP_FIXES = ['spf_add_microsoft', 'spf_create', 'dmarc_create', 'dkim_m365']
/** Connected-service steps that "Set everything up" also runs when their connection exists (in this order: tenant first, Postmaster last). */
export const CONNECT_STEPS = ['ms_add_domain', 'pm_enroll']
