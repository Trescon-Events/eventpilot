/* Email Senders registry: shared types and the small calculations the screens use (warmup day, send-ready date, status). Health score and live checks arrive in later slices. */
export type Lifecycle = 'planned' | 'setting_up' | 'warming' | 'active' | 'retired'
export type Tenant = { id: string; name: string; default_domain: string | null; admin_contact: string | null; licences_total: number | null; licences_used: number | null; notes: string | null }
export type Domain = {
  id: string; domain: string; kind: 'main_event' | 'outreach' | 'transactional' | 'other'; audience: 'commercial' | 'delegates' | 'both' | 'none'
  purpose: string | null; tenant_id: string | null; registrar: string | null; dns_host: string | null; dns_editor: 'us' | 'difc' | 'vendor' | null
  expiry_date: string | null; auto_renew: boolean | null; lifecycle: Lifecycle; notes: string | null
  tracking?: 'sending' | 'portfolio'; renewal_cost?: number | string | null; renewal_currency?: string | null
}
export const costLabel = (d: { renewal_cost?: number | string | null; renewal_currency?: string | null }) => d.renewal_cost == null || d.renewal_cost === '' ? null : `${d.renewal_currency ?? ''} ${Number(d.renewal_cost).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`.trim()
export type Mailbox = {
  id: string; domain_id: string; address: string; display_name: string | null; person: string | null; audience: 'commercial' | 'delegates' | 'none'
  licence_state: 'licensed' | 'shared' | 'none'; warmup_tool: string | null; warmup_started_at: string | null; warmup_days: number; daily_limit: number | null
  lifecycle: Lifecycle; notes: string | null
}
export type MailboxStatus = 'Ready' | 'Warming' | 'At risk' | 'Blocked' | 'Not started' | 'Retired'

const DAY = 86_400_000
export function warmupInfo(m: Pick<Mailbox, 'warmup_started_at' | 'warmup_days' | 'lifecycle'>, now = new Date()) {
  if (m.lifecycle === 'retired') return { status: 'Retired' as MailboxStatus, day: null as number | null, sendReady: null as string | null }
  if (!m.warmup_started_at) return { status: 'Not started' as MailboxStatus, day: null, sendReady: null }
  const start = new Date(m.warmup_started_at + 'T00:00:00Z')
  const day = Math.max(1, Math.floor((now.getTime() - start.getTime()) / DAY) + 1)
  const ready = new Date(start.getTime() + m.warmup_days * DAY)
  return { status: (day > m.warmup_days ? 'Ready' : 'Warming') as MailboxStatus, day: Math.min(day, m.warmup_days), sendReady: ready.toISOString().slice(0, 10) }
}
export const KIND_LABEL: Record<Domain['kind'], string> = { main_event: 'Main event domain', outreach: 'Outreach', transactional: 'Transactional', other: 'Other' }
export const AUDIENCE_LABEL: Record<string, string> = { commercial: 'Commercial', delegates: 'Delegates', both: 'Commercial + delegates', none: '—' }
export const LIFECYCLE_LABEL: Record<Lifecycle, string> = { planned: 'Planned', setting_up: 'Setting up', warming: 'Warming', active: 'Active', retired: 'Retired' }

export type Finding = { level: 'ok' | 'warn' | 'bad'; text: string; fix?: string }
type Part = { points: number; findings: Finding[] }
export type DnsCheck = {
  domain_id: string; checked_at: string; mx_ok: boolean | null; score: number
  spf: Part & { record: string | null }; dkim: Part & { selectors: string[] }; dmarc: Part & { record: string | null; policy: string | null }
  raw: { mx: string[]; mx_result?: Part }
}
export const dnsColor = (score: number | undefined) => (score === undefined ? 'grey' : score >= 36 ? 'teal' : score >= 28 ? 'amber' : 'red') as 'teal' | 'amber' | 'red' | 'grey'

export type LinkRole = 'closely' | 'hubspot_bulk' | 'transactional'
export const ROLE_LABEL: Record<LinkRole, string> = { closely: 'Closely (LinkedIn + email outreach)', hubspot_bulk: 'HubSpot bulk campaigns', transactional: 'Transactional' }
export type SenderLink = { id: string; event_id: string; domain_id: string | null; mailbox_id: string | null; role: LinkRole; status: string; reason: string | null; created_at: string }
export type EventLite = { id: string; name: string; status: string; start: string | null }

export type BlocklistCheck = {
  domain_id: string; checked_at: string; lists_checked: number | null; ok: boolean | null
  listed: { results: { list: string; name: string; status: 'clear' | 'listed' | 'unchecked'; code?: string }[]; points: number; findings: Finding[] }
}

/** Advisory status of a mailbox: its warmup state, downgraded when its domain is on a blocklist (Blocked) or its DNS score is poor (At risk). Never blocks anything. */
export function mailboxStatus(warm: MailboxStatus, dnsScore: number | null | undefined, blocklisted: boolean | undefined, warnBelow = 28): MailboxStatus {
  if (warm === 'Retired' || warm === 'Not started') return warm
  if (blocklisted) return 'Blocked'
  if (typeof dnsScore === 'number' && dnsScore < warnBelow) return 'At risk'
  return warm
}
export const statusColor = (s: MailboxStatus) => (s === 'Ready' ? 'teal' : s === 'Warming' ? 'amber' : s === 'Blocked' ? 'red' : s === 'At risk' ? 'amber' : 'grey') as 'teal' | 'amber' | 'red' | 'grey'
