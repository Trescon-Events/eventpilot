import { supabaseAdmin } from '@/app/lib/supabase'
import { sendAlert } from '@/app/lib/alerts/send'
import type { DnsCheck, BlocklistCheck, Finding } from './types'
import { THRESHOLD_DEFAULTS, getThresholds, type Thresholds } from './thresholds'
import { listProposals } from './dns-apply'
import { describeChange } from './dns-fixes'

/* Turns the latest check results into open/resolved alerts (email_alerts), emails Fouzan about NEW critical ones once, and sends one daily digest.
   An alert is identified by (domain, type): while the problem persists it stays one open alert; when the check passes again it is resolved automatically. */
const BASE = 'https://eventpilot.tresconglobal.com/admin/marketing/email-senders'
type Draft = { type: string; severity: 'warning' | 'critical'; title: string; what: string; why: string; fix: string }

const lines = (f: Finding[]) => f.filter(x => x.level !== 'ok')
export function draftsFor(domain: string, dns: DnsCheck | undefined, bl: BlocklistCheck | undefined, expiry: string | null, now = new Date(), opts: { th?: Thresholds; autoRenew?: boolean | null; unused?: boolean; adminDecision?: string | null; dnsFixes?: string[] } = {}): Draft[] {
  const th = opts.th ?? THRESHOLD_DEFAULTS
  const out: Draft[] = []
  if (opts.adminDecision === 'stop') {   // an admin decided to let this domain go: only warn if it would still renew by itself
    if (expiry && opts.autoRenew === true) {
      const days = Math.floor((new Date(expiry + 'T00:00:00Z').getTime() - now.getTime()) / 86_400_000)
      if (days <= 60) out.push({ type: 'domain_stop_autorenew_on', severity: days <= th.expiry_critical_days ? 'critical' : 'warning', title: `${domain} was marked STOP but auto-renew is still ON (expires in ${Math.max(days, 0)} days)`, what: `An admin decided to let ${domain} lapse, but auto-renew is still switched on at the registrar, so it will be renewed and charged on ${expiry}.`, why: 'We would pay for a domain we decided not to keep.', fix: 'Switch auto-renew OFF for this domain at the registrar (GoDaddy > Domain Portfolio > the domain > Auto-renew). If the decision has changed, set it back to Keep in EventPilot.' })
    }
    return out
  }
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
  if (expiry) {
    const days = Math.floor((new Date(expiry + 'T00:00:00Z').getTime() - now.getTime()) / 86_400_000)
    if (days <= th.expiry_warn_days) out.push({ type: 'domain_expiry', severity: days <= th.expiry_critical_days ? 'critical' : 'warning', title: `${domain} expires in ${Math.max(days, 0)} days`, what: `The domain registration ends on ${expiry}.`, why: 'If it lapses, mail stops and the domain can be taken by someone else.', fix: 'Renew the domain at its registrar, or turn on auto-renew.' })
  }
  if (expiry && opts.autoRenew === false) {
    const days = Math.floor((new Date(expiry + 'T00:00:00Z').getTime() - now.getTime()) / 86_400_000)
    if (days <= 60 && days > th.expiry_warn_days) out.push({ type: 'domain_autorenew_off', severity: 'warning', title: `${domain}: auto-renew is OFF and it expires in ${days} days`, what: `Auto-renew is switched off at the registrar and the registration ends on ${expiry}.`, why: 'If nobody renews it by hand, the domain lapses and its mailboxes stop working.', fix: 'Either turn auto-renew on at the registrar, or renew it by hand before the expiry date. If the domain is no longer needed, retire it in Email Senders instead.' })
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
      const who = p.host === 'other' ? ` A person must make this change at the domain's DNS host (EventPilot cannot edit it there).` : !p.ready ? ` EventPilot can apply this once the ${p.host === 'godaddy' ? 'GoDaddy write' : 'Cloudflare'} token is saved (Renewals / DNS fixes page).` : ` EventPilot can apply this: open DNS fixes and click Apply${x.autoAllowed ? ', or switch on automatic fixing' : ''}.`
      return `${x.label} - ${what}.${who}${x.humanAfter ? ' Then: ' + x.humanAfter : ''}`
    }))
  } catch { /* planner unavailable: fall back to the generic fix text */ }
  const used = new Set<string>([...(boxRows ?? []).map(b => b.domain_id), ...(linkRows ?? []).map(l => l.domain_id).filter(Boolean)])
  const dns = new Map<string, DnsCheck>(); for (const r of dnsRows ?? []) if (!dns.has(r.domain_id)) dns.set(r.domain_id, r)
  const bl = new Map<string, BlocklistCheck>(); for (const r of blRows ?? []) if (!bl.has(r.domain_id)) bl.set(r.domain_id, r)
  const openKey = new Map((open ?? []).map(a => [`${a.entity_id}:${a.type}`, a]))
  const wanted = new Set<string>(); const opened: { id: string; domain: string; d: Draft }[] = []
  for (const dom of domains ?? []) {
    for (const d of draftsFor(dom.domain, dns.get(dom.id), bl.get(dom.id), dom.expiry_date, new Date(), { th, dnsFixes: fixText.get(dom.id), autoRenew: dom.auto_renew, adminDecision: dom.admin_decision, unused: dom.tracking === 'sending' && dom.kind !== 'main_event' && dom.kind !== 'transactional' && !used.has(dom.id) })) {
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
    if (now?.length) {
      const html = `<p>${now.length} open email sender problem${now.length > 1 ? 's' : ''}:</p><ul>${now.map(a => `<li><b>${a.severity === 'critical' ? 'URGENT: ' : ''}${a.title}</b><br>${a.fix_steps}</li>`).join('')}</ul><p><a href="${BASE}/alerts">Open Email Senders alerts</a></p>`
      digest = await sendAlert('email_sender_digest', { subject: `Email senders daily digest: ${now.length} open`, html, bellTitle: 'Email senders daily digest', bellBody: `${now.length} open problem${now.length > 1 ? 's' : ''}`, link: '/admin/marketing/email-senders/alerts' })
    }
  }
  return { opened: opened.length, resolved: resolve.length, urgentSent: pending?.length ?? 0, digest }
}
