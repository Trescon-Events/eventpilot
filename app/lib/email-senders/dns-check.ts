import { Resolver } from 'node:dns/promises'

/* DNS health for one sending domain: MX, SPF, DKIM, DMARC. `lookupDomain` does the (read-only) DNS queries; `scoreDns` is pure and turns the raw answers into points (out of 40) plus plain-language findings. Blocklists, reputation and hygiene points arrive in later slices. */
export type DnsRaw = { mx: string[]; spf: string[]; dmarc: string[]; dkim: Record<string, string[]> }
export type Finding = { level: 'ok' | 'warn' | 'bad'; text: string; fix?: string }
export type DnsResult = {
  mx_ok: boolean
  spf: { record: string | null; ok: boolean; points: number; findings: Finding[] }
  dkim: { selectors: string[]; ok: boolean; points: number; findings: Finding[] }
  dmarc: { record: string | null; policy: string | null; rua: string | null; ok: boolean; points: number; findings: Finding[] }
  mx: { hosts: string[]; points: number; findings: Finding[] }
  score: number
}
export const DNS_MAX = 40
const SELECTORS_M365 = ['selector1', 'selector2']
const SELECTORS_COMMON = ['selector1', 'selector2', 'google', 'default', 'resend', 's1', 's2', 'k1', 'brevo1', 'brevo2', 'hs1', 'hs2']
/** HubSpot signs with hs1-<portal>/hs2-<portal>; the portal id is in its SPF include (<portal>.spfNN.hubspotemail.net). */
export const hubspotSelectors = (spf: string[]) => [...new Set(spf.flatMap(s => [...s.matchAll(/(\d{5,})\.spf\d+\.hubspotemail\.net/gi)].map(m => m[1])))].flatMap(id => [`hs1-${id}`, `hs2-${id}`])

export async function lookupDomain(domain: string, microsoft: boolean): Promise<DnsRaw> {
  const r = new Resolver({ timeout: 4000, tries: 2 }); r.setServers(['1.1.1.1', '8.8.8.8'])
  const txt = async (n: string) => (await r.resolveTxt(n).catch(() => [] as string[][])).map(c => c.join(''))
  const mx = (await r.resolveMx(domain).catch(() => [])).sort((a, b) => a.priority - b.priority).map(m => m.exchange.toLowerCase().replace(/\.$/, ''))
  const [spfAll, dmarc] = await Promise.all([txt(domain), txt(`_dmarc.${domain}`)])
  const dkim: Record<string, string[]> = {}
  const sels = microsoft ? SELECTORS_M365 : [...SELECTORS_COMMON, ...hubspotSelectors(spfAll)]
  await Promise.all(sels.map(async s => {
    const n = `${s}._domainkey.${domain}`
    const cname = await r.resolveCname(n).catch(() => [] as string[])
    const t = cname.length ? [] : await txt(n)
    const found = [...cname.map(c => `CNAME ${c}`), ...t.filter(x => /v=DKIM1|p=/.test(x)).map(x => `TXT ${x.slice(0, 60)}`)]
    if (found.length) dkim[s] = found
  }))
  return { mx, spf: spfAll.filter(t => /^v=spf1(\s|$)/i.test(t)), dmarc: dmarc.filter(t => /^v=DMARC1/i.test(t)), dkim }
}

export function scoreDns(raw: DnsRaw, opts: { microsoft: boolean; expectsMail: boolean }): DnsResult {
  // MX (5)
  const mxF: Finding[] = []; let mxPts = 0
  if (!raw.mx.length) mxF.push({ level: opts.expectsMail ? 'bad' : 'warn', text: 'No mail server (MX) is set for this domain.', fix: opts.expectsMail ? 'Add the MX record Microsoft 365 gives for this domain.' : undefined })
  else if (opts.microsoft && !raw.mx.every(h => h.endsWith('.mail.protection.outlook.com'))) { mxPts = 2; mxF.push({ level: 'warn', text: `MX points at ${raw.mx[0]}, not Microsoft 365.`, fix: 'Point MX at the <domain>.mail.protection.outlook.com address shown in the Microsoft 365 admin centre.' }) }
  else { mxPts = 5; mxF.push({ level: 'ok', text: `Mail is routed to ${raw.mx[0]}.` }) }

  // SPF (10)
  const spfF: Finding[] = []; let spfPts = 0; const spf = raw.spf[0] ?? null
  if (!spf) spfF.push({ level: 'bad', text: 'No SPF record. Receivers cannot tell which servers may send for this domain.', fix: 'Add a TXT record: v=spf1 include:spf.protection.outlook.com -all (for Microsoft 365).' })
  else {
    if (raw.spf.length > 1) spfF.push({ level: 'bad', text: 'More than one SPF record. Receivers treat this as an error and ignore SPF.', fix: 'Merge them into a single SPF record.' })
    else spfPts += 4
    const end = /\s([-~+?])all\s*$/i.exec(spf)?.[1]
    if (end === '-' ) { spfPts += 3; spfF.push({ level: 'ok', text: 'Strict SPF (-all): mail from other servers is rejected.' }) }
    else if (end === '~') { spfPts += 2; spfF.push({ level: 'warn', text: 'Soft SPF (~all): mail from other servers is only flagged.', fix: 'Once sending is stable, change ~all to -all.' }) }
    else spfF.push({ level: 'bad', text: 'SPF does not end in -all or ~all, so it protects nothing.', fix: 'End the record with -all.' })
    const lookups = (spf.match(/\b(include:|a\b|mx\b|ptr\b|exists:|redirect=)/gi) ?? []).length
    if (lookups > 10) spfF.push({ level: 'bad', text: `SPF needs about ${lookups} lookups; the limit is 10.`, fix: 'Remove unused include: entries.' })
    else spfPts += 3
    if (opts.microsoft && !/include:spf\.protection\.outlook\.com/i.test(spf)) { spfPts = Math.max(0, spfPts - 3); spfF.push({ level: 'bad', text: 'SPF does not include Microsoft 365.', fix: 'Add include:spf.protection.outlook.com.' }) }
  }

  // DKIM (15)
  const dkF: Finding[] = []; let dkPts = 0; const sels = Object.keys(raw.dkim)
  if (opts.microsoft) {
    dkPts = sels.length * 7.5
    for (const s of SELECTORS_M365) dkF.push(raw.dkim[s] ? { level: 'ok', text: `${s} key is published.` } : { level: 'bad', text: `${s} key is missing.`, fix: `Add the ${s}._domainkey CNAME from the Microsoft 365 Defender DKIM page, then enable signing.` })
  } else if (sels.length) { dkPts = 15; dkF.push({ level: 'ok', text: `DKIM key found (${sels.join(', ')}).` }) }
  else dkF.push({ level: opts.expectsMail ? 'bad' : 'warn', text: 'No DKIM key found under common names. Selector names differ by provider, so this may be a false alarm.', fix: 'Confirm the selector in the email provider, or add it to the registry.' })

  // DMARC (10)
  const dmF: Finding[] = []; let dmPts = 0; const dm = raw.dmarc[0] ?? null
  const policy = dm ? (/;\s*p=(\w+)/i.exec(dm)?.[1] ?? /^v=DMARC1;\s*p=(\w+)/i.exec(dm)?.[1] ?? null)?.toLowerCase() ?? null : null
  const rua = dm ? (/rua=([^;\s]+)/i.exec(dm)?.[1] ?? null) : null
  if (!dm) dmF.push({ level: 'bad', text: 'No DMARC record. Gmail and Yahoo expect one from bulk senders.', fix: 'Add a TXT record at _dmarc: v=DMARC1; p=quarantine;' })
  else if (policy === 'reject') { dmPts = 10; dmF.push({ level: 'ok', text: 'DMARC policy is reject: the strongest protection.' }) }
  else if (policy === 'quarantine') { dmPts = 9; dmF.push({ level: 'ok', text: 'DMARC policy is quarantine: spoofed mail goes to spam.' }) }
  else if (policy === 'none') { dmPts = 5; dmF.push({ level: 'warn', text: 'DMARC is in monitoring mode (p=none): it does not stop spoofing.', fix: 'Move to p=quarantine, then p=reject.' }) }
  else dmF.push({ level: 'bad', text: 'DMARC record has no valid policy.', fix: 'Set p=quarantine or p=reject.' })
  if (dm && !rua) dmF.push({ level: 'warn', text: 'No report address (rua). You will not receive DMARC reports. Left off on purpose for now.' })

  const total = Math.round(Math.min(mxPts, 5) + Math.min(spfPts, 10) + Math.min(dkPts, 15) + dmPts)
  return {
    mx_ok: raw.mx.length > 0,
    mx: { hosts: raw.mx, points: mxPts, findings: mxF },
    spf: { record: spf, ok: spfPts >= 8, points: Math.min(spfPts, 10), findings: spfF },
    dkim: { selectors: sels, ok: opts.microsoft ? sels.length === 2 : sels.length > 0, points: Math.min(dkPts, 15), findings: dkF },
    dmarc: { record: dm, policy, rua, ok: dmPts >= 9, points: dmPts, findings: dmF },
    score: total,
  }
}
