import { supabaseAdmin } from '@/app/lib/supabase'
import { lookupDomain, scoreDns } from './dns-check'
import { lookupBlocklists, scoreBlocklists } from './blocklist-check'

/* Runs the DNS and blocklist checks for one domain, or all non-retired domains, and stores a row in email_dns_checks and one in email_blocklist_checks. Read-only against DNS; writes only our own table. */
export async function runDnsChecks(onlyDomainId?: string) {
  let q = supabaseAdmin.from('email_domains').select('id, domain, kind, tenant_id, lifecycle').eq('tracking', 'sending').neq('lifecycle', 'retired')
  if (onlyDomainId) q = q.eq('id', onlyDomainId)
  const { data: domains, error } = await q
  if (error) throw new Error(error.message)
  const { data: boxes } = await supabaseAdmin.from('email_mailboxes').select('domain_id')
  const withMail = new Set((boxes ?? []).map(b => b.domain_id))
  const out: { domain: string; score: number; blocklist: number }[] = []
  for (const d of domains ?? []) {
    const microsoft = !!d.tenant_id
    const expectsMail = withMail.has(d.id) || d.kind === 'transactional'
    const raw = await lookupDomain(d.domain, microsoft)
    const r = scoreDns(raw, { microsoft, expectsMail })
    const { error: e } = await supabaseAdmin.from('email_dns_checks').insert({ domain_id: d.id, mx_ok: r.mx_ok, spf: r.spf, dkim: r.dkim, dmarc: r.dmarc, raw: { ...raw, mx_result: r.mx }, score: r.score })
    if (e) throw new Error(e.message)
    const b = scoreBlocklists(await lookupBlocklists(d.domain))
    const { error: e2 } = await supabaseAdmin.from('email_blocklist_checks').insert({ domain_id: d.id, lists_checked: b.results.filter(x => x.status !== 'unchecked').length, listed: { results: b.results, points: b.points, findings: b.findings }, ok: b.ok })
    if (e2) throw new Error(e2.message)
    out.push({ domain: d.domain, score: r.score, blocklist: b.points })
  }
  return out
}
