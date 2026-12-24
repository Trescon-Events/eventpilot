import { supabaseAdmin } from '@/app/lib/supabase'
import { sendAlert } from '@/app/lib/alerts/send'
import type { DnsCheck, BlocklistCheck, Finding } from './types'
import { THRESHOLD_DEFAULTS, getThresholds, type Thresholds } from './thresholds'
import { listProposals } from './dns-apply'
import { openTasksHtml } from './tasks'
import { describeChange } from './dns-fixes'

/* Turns the latest check results into open/resolved alerts (email_alerts), emails Fouzan about NEW critical ones once, and sends one daily digest.
   An alert is identified by (domain, type): while the problem persists it stays one open alert; when the check passes again it is resolved automatically. */
const BASE = 'https://eventpilot.tresconglobal.com/admin/marketing/email-senders'
type Draft = { type: string; severity: 'warning' | 'critical'; title: string; what: string; why: string; fix: string }

const lines = (f: Finding[]) => f.filter(x => x.level !== 'ok')
export function draftsFor(domain: string, dns: DnsCheck | undefined, bl: BlocklistCheck | undefined, expiry: string | null, now = new Date(), opts: { th?: Thresholds; autoRenew?: boolean | null; unused?: boolean; adminDecision?: string | null; dnsFixes?: string[]; spamRate?: number | null } = {}): Draft[] {
  const th = opts.th ?? THRESHOLD_DEFAULTS
  const out: Draft[] = []
  if (opts.adminDecision === 'stop') return out   // an admin decided to let this domain lapse: no renewal alerts for it. (Auto-renew is never alerted on: every renewal here is paid by hand.)
  if (bl?.ok === false) {
    const names = bl.listed.results.filter(r => r.status === 'listed').map(r => r.name).join(', ')
    out.push({ type: 'blocklisted', severity: 'critical', title: `${domain} is on a blocklist (${names})`, what: `${names} now list ${domain}.`, why: 'Mail from this domain is likely to be filtered as spam or rejected. Every further send makes it worse.', fix: 'Stop all sending from this domain now. Find the cause (usually an unverified list or spam complaints), fix it, then request delisting on the blocklist\'s website.' })
  }
  if (dns) {
    const f = [...dns.spf.findings, ...dns.dkim.findings, ...dns.dmarc.findings, ...(dns.raw.mx_result?.findings ?? [])]
    const bad = lines(f).filter(x => x.level === 'bad')
    if (bad.length || dns.score < th.dns_warn_score) {
      const lost = dns.score < th.dns_critical_score || !dns.spf.record || !dns.dmarc.record
      out.push({ type: 'dns_problem', severity: lost ? 'critical' : 'warning', title: `${domain}: email setup problem (DNS ${dns.score}/40)`, what: bad.map(x => x.text).join(' ') || `DNS health dropped to ${dns.score}/40.`, why: 'Without correct SPF, DKIM and DMARC records, Gmail and Outlook are more likely to send this domain\'s mail to spam or reject it.', fix: [...(opts.dnsFixes ?? []), ...(opts.dnsFixes?.length ? [] : bad.map(x => x.fix).filter(Boolean))].join(' ') || 'Open the domain page for the failing check.' })
    }
  }
  if (typeof opts.spamRate === 'number' && opts.spamRate >= 0.001) out.push({ type: 'postmaster_spam', severity: opts.spamRate >= 0.003 ? 'critical' : 'warning', title: `${domain}: Gmail users mark ${(opts.spamRate * 100).toFixed(2)}% of its mail as spam`, what: `Google Postmaster Tools reports a user-reported spam rate of ${(opts.spamRate * 100).toFixed(2)}% over the last week. Google asks senders to stay under 0.10% and never reach 0.30%.`, why: 'Above 0.30% Gmail starts sending the domain\'s mail to spam or rejecting it, for every campaign.', fix: 'Pause campaigns from this domain. Check the list that was mailed (unverified or old contacts are the usual cause), remove non-engaged recipients, make unsubscribing easy, then resume slowly. EventPilot re-reads the rate daily and closes this alert when it falls under 0.10%.' })
  if (expiry) {
    const days = Math.floor((new Date(expiry + 'T00:00:00Z').getTime() - now.getTime()) / 86_400_000)
    if (days <= th.expiry_warn_days) out.push({ type: 'domain_expiry', severity: days <= th.expiry_critical_days ? 'critical' : 'warning', title: `${domain} expires in ${Math.max(days, 0)} days`, what: `The domain registration ends on ${expiry}.`, why: 'If it lapses, mail stops and the domain can be taken by someone else.', fix: 'Renew it by hand (payments here are manual): GoDaddy > Domain Portfolio > the domain > Renew. EventPilot picks up the new expiry date at the next daily sync. If the domain is not needed, let it lapse and mark it Stop on the Renewals page.' })
  }
  if (opts.unused) out.push({ type: 'domain_unused', severity: 'warning', title: `${domain} is not used by any mailbox or event`, what: 'No mailbox sends from this domain and no event is linked to it.', why: 'We pay to renew it every year for nothing, and idle domains are an easy target for lookalike abuse.', fix: 'Decide whether it has a future use. If yes, link it to an event or add mailboxes. If not, mark it Retired in Email Senders and switch auto-renew off at the registrar so it lapses.' })
  return out
}

export async function syncAlerts(opts: { digest?: boolean } = {}) {
  const th = await getThresholds()
  const [{ data: boxRows }, { data: linkRows }] = await Promise.all([supabaseAdmin.from('email_mailboxes').select('domain_id'), supabaseAdmin.from('email_sender_links').select('domain_id, mailbox_id').eq('status', 'active')])
  const [{ data: domains }, { data: dnsRows }, { data: blRows }, { data: open }] = await Promise.all([
    supabaseAdmin.from('email_domains').select('id, domain, kind, tracking, expiry_date, auto_renew, lifecycle, admin_decision').neq('lifecycle', 'retired'),
    supabaseAdmin.from('email_dns_checks').select('*').order('checked_at', { ascending: false }).limit(400),
    supabaseAdmin.from('email_blocklist_checks').select('*').order('checked_at', { ascending: false }).limit(400),
    supabaseAdmin.from('email_alerts').select('*').is('resolved_at', null),
  ])
  const fixText = new Map<string, string[]>()   // domain id -> plain instructions, from the DNS fix planner (what EventPilot can apply, what a person must do)
  try {
    for (const p of await listProposals()) fixText.set(p.domain_id, p.proposals.map(x => {
      const what = x.changes.map(describeChange).join('; ')
      const who = p.host === 'other' ? ` A person must make this change at the domain's DNS host (EventPilot cannot edit it there).` : !p.ready ? ` EventPilot can apply this once the ${p.host === 'godaddy' ? 'GoDaddy write' : 'Cloudflare'} token is saved (Domains > DNS fixes page).` : ` EventPilot can apply this: open DNS fixes and click Apply${x.autoAllowed ? ', or switch on automatic fixing' : ''}.`
      return `${x.label} - ${what}.${who}${x.humanAfter ? ' Then: ' + x.humanAfter : ''}`
    }))
  } catch { /* planner unavailable: fall back to the generic fix text */ }
  const spam = new Map<string, number>()
  try { const { data: rd } = await supabaseAdmin.from('email_reputation_readings').select('domain_id, value, read_at').eq('source', 'postmaster').eq('metric', 'spam_rate').order('read_at', { ascending: false }).limit(300); for (const r of rd ?? []) if (!spam.has(r.domain_id) && r.value !== null && !Number.isNaN(Number(r.value))) spam.set(r.domain_id, Number(r.value)) } catch { /* readings unavailable */ }
  const used = new Set<string>([...(boxRows ?? []).map(b => b.domain_id), ...(linkRows ?? []).map(l => l.domain_id).filter(Boolean)])
  const dns = new Map<string, DnsCheck>(); for (const r of dnsRows ?? []) if (!dns.has(r.domain_id)) dns.set(r.domain_id, r)
  const bl = new Map<string, BlocklistCheck>(); for (const r of blRows ?? []) if (!bl.has(r.domain_id)) bl.set(r.domain_id, r)
  const openKey = new Map((open ?? []).map(a => [`${a.entity_id}:${a.type}`, a]))
  const wanted = new Set<string>(); const opened: { id: string; domain: string; d: Draft }[] = []
  for (const dom of domains ?? []) {
    for (const d of draftsFor(dom.domain, dns.get(dom.id), bl.get(dom.id), dom.expiry_date, new Date(), { th, spamRate: spam.get(dom.id), dnsFixes: fixText.get(dom.id), autoRenew: dom.auto_renew, adminDecision: dom.admin_decision, unused: dom.tracking === 'sending' && dom.kind !== 'main_event' && dom.kind !== 'transactional' && !used.has(dom.id) })) {
      const key = `${dom.id}:${d.type}`; wanted.add(key)
      const cur = openKey.get(key)
      const body = { severity: d.severity, title: d.title, what_happened: d.what, why_it_matters: d.why, fix_steps: d.fix }
      if (cur) await supabaseAdmin.from('email_alerts').update(body).eq('id', cur.id)
      else { const { data } = await supabaseAdmin.from('email_alerts').insert({ entity_type: 'domain', entity_id: dom.id, type: d.type, ...body }).select('id').single(); if (data) opened.push({ id: data.id, domain: dom.domain, d }) }
    }
  }
  const resolve = (open ?? []).filter(a => !wanted.has(`${a.entity_id}:${a.type}`))
  if (resolve.length) await supabaseAdmin.from('email_alerts').update({ resolved_at: new Date().toISOString() }).in('id', resolve.map(a => a.id))

  // Urgent email: new critical alerts, and any critical one an earlier send failed to deliver.
  const { data: pending } = await supabaseAdmin.from('email_alerts').select('*').is('resolved_at', null).eq('severity', 'critical').is('notified_at', null)
  if (pending?.length) {
    const html = pending.map(a => `<p><b>${a.title}</b><br>${a.what_happened}<br><i>Why it matters:</i> ${a.why_it_matters}<br><i>What to do:</i> ${a.fix_steps}</p>`).join('')
    const ok = await sendAlert('email_sender_critical', { subject: `Urgent: ${pending.length} email sender problem${pending.length > 1 ? 's' : ''}`, html: `${html}<p><a href="${BASE}/alerts">Open Email Senders alerts</a></p>`, bellTitle: pending[0].title, bellBody: pending.length > 1 ? `${pending.length} urgent email sender problems` : pending[0].what_happened, link: '/admin/marketing/email-senders/alerts' })
    if (ok) await supabaseAdmin.from('email_alerts').update({ notified_at: new Date().toISOString() }).in('id', pending.map(a => a.id))
  }

  let digest = false
  if (opts.digest) {
    const { data: now } = await supabaseAdmin.from('email_alerts').select('*').is('resolved_at', null).order('severity', { ascending: true })
    const tasksHtml = await openTasksHtml().catch(() => '')
    if (now?.length || tasksHtml) {
      const html = `${now?.length ? `<p>${now.length} open email sender problem${now.length > 1 ? 's' : ''}:</p><ul>${now.map(a => `<li><b>${a.severity === 'critical' ? 'URGENT: ' : ''}${a.title}</b><br>${a.fix_steps}</li>`).join('')}</ul><p><a href="${BASE}/alerts">Open Email Senders alerts</a></p>` : ''}${tasksHtml}`
      digest = await sendAlert('email_sender_digest', { subject: `Email senders daily digest: ${now?.length ?? 0} open`, html, bellTitle: 'Email senders daily digest', bellBody: `${now?.length ?? 0} open problem(s), tasks waiting`, link: '/admin/marketing/email-senders/alerts' })
    }
  }
  return { opened: opened.length, resolved: resolve.length, urgentSent: pending?.length ?? 0, digest }
}
