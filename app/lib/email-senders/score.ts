import type { Domain, DnsCheck, BlocklistCheck } from './types'

/* Overall domain health out of 100: DNS 40, blocklists 25, reputation 20, hygiene 15.
   Reputation comes from the latest reading (Google Postmaster rating recorded by hand, or a Mailivery health score). A domain with no reading yet is scored out of the other 80 points and scaled to 100, so it is never punished for missing data it cannot have yet (new warmup domains). Each lost point lists its reason. */
export type Reading = { source: 'postmaster' | 'snds' | 'mailivery'; metric: string; value: string | null; read_at: string }
export type Overall = { score: number; max: number; basis: 'complete' | 'no reputation data yet' | 'no checks yet'; reasons: string[]; parts: { dns: number | null; blocklists: number | null; reputation: number | null; hygiene: number }; }

export const POSTMASTER_RATINGS: Record<string, number> = { high: 20, medium: 13, low: 5, bad: 0 }

export function reputationPoints(r: Reading[]): { points: number | null; reason?: string } {
  const pm = r.filter(x => x.source === 'postmaster' && x.metric === 'domain_reputation').sort((a, b) => b.read_at.localeCompare(a.read_at))[0]
  if (pm) { const p = POSTMASTER_RATINGS[String(pm.value).toLowerCase()]; if (p !== undefined) return { points: p, reason: p < 20 ? `Google Postmaster rates this domain ${pm.value}.` : undefined } }
  const ml = r.filter(x => x.source === 'mailivery' && x.metric === 'health_score').sort((a, b) => b.read_at.localeCompare(a.read_at))[0]
  const n = ml ? Number(ml.value) : NaN
  if (Number.isFinite(n)) { const p = Math.round(Math.max(0, Math.min(100, n)) / 5); return { points: p, reason: p < 20 ? `Mailivery health score is ${n}/100.` : undefined } }
  return { points: null }
}

export function hygienePoints(d: Pick<Domain, 'registrar' | 'dns_host' | 'expiry_date' | 'purpose' | 'dns_editor'>): { points: number; reasons: string[] } {
  const reasons: string[] = []; let p = 0
  if (d.registrar && d.dns_host) p += 5; else reasons.push('Registrar or DNS host is not recorded.')
  if (d.expiry_date) p += 5; else reasons.push('No renewal date recorded, so expiry cannot be watched.')
  if (d.purpose && d.dns_editor) p += 5; else reasons.push('Purpose or who edits its DNS is not recorded.')
  return { points: p, reasons }
}

export function overallScore(d: Domain, dns?: DnsCheck, bl?: BlocklistCheck, readings: Reading[] = []): Overall {
  const hy = hygienePoints(d); const rep = reputationPoints(readings)
  const dnsP = dns ? dns.score : null; const blP = bl ? (bl.ok === false ? 0 : bl.listed.points) : null
  const reasons = [...hy.reasons]; if (rep.reason) reasons.push(rep.reason)
  if (dns && dns.score < 40) reasons.push(`DNS setup scores ${dns.score}/40.`)
  if (bl && bl.listed.points < 25) reasons.push(bl.ok === false ? 'Listed on a blocklist.' : 'Some blocklists could not be checked.')
  if (dnsP === null || blP === null) return { score: 0, max: 0, basis: 'no checks yet', reasons: ['The daily checks have not run for this domain yet.', ...reasons], parts: { dns: dnsP, blocklists: blP, reputation: rep.points, hygiene: hy.points } }
  const got = dnsP + blP + hy.points + (rep.points ?? 0); const max = 40 + 25 + 15 + (rep.points === null ? 0 : 20)
  return { score: Math.round((got / max) * 100), max, basis: rep.points === null ? 'no reputation data yet' : 'complete', reasons, parts: { dns: dnsP, blocklists: blP, reputation: rep.points, hygiene: hy.points } }
}
export const scoreColor = (n: number) => (n >= 90 ? 'teal' : n >= 70 ? 'amber' : 'red') as 'teal' | 'amber' | 'red'
