/* DNS fixes EventPilot can propose (and, for a short allowlist, apply). PURE: no network. Each fix says which DNS records it touches (`targets`) and, given the records
   as they are RIGHT NOW (`read`), what they should become (`plan`). The same `plan` runs for the preview (records taken from the last check) and for the real apply
   (records read live from the DNS host), so an apply can never overwrite something that changed since the preview. Only the one record a fix targets is ever
   changed; other TXT records at the same name (site verifications and so on) are carried over untouched. */
export type RecType = 'TXT' | 'CNAME'
export type Change = { type: RecType; name: string; before: string[]; after: string[] }          // name is relative to the zone: '@', '_dmarc', 'selector1._domainkey'
export type FixKey = 'spf_add_microsoft' | 'spf_create' | 'spf_hardfail' | 'dmarc_create' | 'dmarc_quarantine' | 'dkim_m365'
export type FixCtx = { domain: string; kind: string; microsoft: boolean; tenantInitial: string | null }
export type Read = (type: RecType, name: string) => string[]
export type FixDef = {
  key: FixKey; label: string; why: string; risk: 'low' | 'medium' | 'high'
  /** Only these fixes may ever run without a click, and only on outreach domains (and only when an admin has switched automatic fixing on). */
  autoAllowed: boolean
  targets: (c: FixCtx) => { type: RecType; name: string }[]
  plan: (c: FixCtx, read: Read) => Change[]
  /** A step only a person can do after the records are in place. */
  humanAfter?: string
}
const SPF_MS = 'include:spf.protection.outlook.com'
const isSpf = (v: string) => /^v=spf1(\s|$)/i.test(v.trim())
const isDmarc = (v: string) => /^v=DMARC1/i.test(v.trim())
const spfOf = (vals: string[]) => vals.filter(isSpf)

/** Insert a mechanism just before the final all-term (or at the end when there is none). */
export function spfInsert(spf: string, mech: string): string {
  const t = spf.trim()
  const m = /\s([-~+?]all)\s*$/i.exec(t)
  return m ? `${t.slice(0, m.index)} ${mech} ${m[1]}` : `${t} ${mech}`
}
export function spfHardFail(spf: string): string { return spf.trim().replace(/\s~all\s*$/i, ' -all') }
export const dkimTarget = (domain: string, sel: 'selector1' | 'selector2', tenantInitial: string) => `${sel}-${domain.replace(/\./g, '-')}._domainkey.${tenantInitial}`

const swap = (vals: string[], was: string, now: string) => vals.map(v => (v === was ? now : v))
const unchanged = (c: Change) => c.before.length === c.after.length && c.before.every((v, i) => v === c.after[i])

export const FIXES: Record<FixKey, FixDef> = {
  spf_add_microsoft: {
    key: 'spf_add_microsoft', label: 'Add Microsoft 365 to the SPF record', risk: 'low', autoAllowed: true,
    why: 'The SPF record does not authorise Microsoft 365, so mail sent from the mailboxes can fail SPF and land in spam.',
    targets: () => [{ type: 'TXT', name: '@' }],
    plan: (_c, read) => { const cur = read('TXT', '@'), s = spfOf(cur); if (s.length !== 1 || new RegExp(SPF_MS.replace(/\./g, '\\.'), 'i').test(s[0])) return []; return [{ type: 'TXT', name: '@', before: cur, after: swap(cur, s[0], spfInsert(s[0], SPF_MS)) }] },
  },
  spf_create: {
    key: 'spf_create', label: 'Create the missing SPF record', risk: 'low', autoAllowed: true,
    why: 'There is no SPF record, so receivers cannot tell which servers may send for this domain.',
    targets: () => [{ type: 'TXT', name: '@' }],
    plan: (c, read) => { if (!c.microsoft) return []; const cur = read('TXT', '@'); if (spfOf(cur).length) return []; return [{ type: 'TXT', name: '@', before: cur, after: [...cur, `v=spf1 ${SPF_MS} -all`] }] },
  },
  spf_hardfail: {
    key: 'spf_hardfail', label: 'Tighten SPF from ~all to -all', risk: 'medium', autoAllowed: false,
    why: 'Soft SPF only flags mail from unlisted servers; strict SPF makes receivers reject it. Safe once every sender (Microsoft 365, HubSpot, others) is listed.',
    targets: () => [{ type: 'TXT', name: '@' }],
    plan: (_c, read) => { const cur = read('TXT', '@'), s = spfOf(cur); if (s.length !== 1 || !/\s~all\s*$/i.test(s[0])) return []; return [{ type: 'TXT', name: '@', before: cur, after: swap(cur, s[0], spfHardFail(s[0])) }] },
  },
  dmarc_create: {
    key: 'dmarc_create', label: 'Create the missing DMARC record', risk: 'low', autoAllowed: true,
    why: 'Gmail and Yahoo expect a DMARC record from bulk senders. Outreach domains get p=quarantine; other domains start at p=none (monitor only) so nothing legitimate is blocked.',
    targets: () => [{ type: 'TXT', name: '_dmarc' }],
    plan: (c, read) => { const cur = read('TXT', '_dmarc'); if (cur.some(isDmarc)) return []; const v = c.kind === 'outreach' ? 'v=DMARC1; p=quarantine; adkim=r; aspf=r;' : 'v=DMARC1; p=none;'; return [{ type: 'TXT', name: '_dmarc', before: cur, after: [...cur, v] }] },
  },
  dmarc_quarantine: {
    key: 'dmarc_quarantine', label: 'Move DMARC from p=none to p=quarantine', risk: 'high', autoAllowed: false,
    why: 'p=none only monitors. p=quarantine sends spoofed mail to spam, but also any real mail that is not properly signed or listed in SPF, so check every sender first (HubSpot, Closely, the website).',
    targets: () => [{ type: 'TXT', name: '_dmarc' }],
    plan: (_c, read) => { const cur = read('TXT', '_dmarc'), d = cur.filter(isDmarc); if (d.length !== 1 || !/(^|;)\s*p=none\b/i.test(d[0])) return []; return [{ type: 'TXT', name: '_dmarc', before: cur, after: swap(cur, d[0], d[0].replace(/(^|;)(\s*)p=none\b/i, '$1$2p=quarantine')) }] },
  },
  dkim_m365: {
    key: 'dkim_m365', label: 'Publish the Microsoft 365 DKIM keys (CNAME records)', risk: 'low', autoAllowed: true,
    why: 'Microsoft signs outgoing mail with these keys. Without them mail is unsigned and more likely to be treated as spam.',
    humanAfter: 'In the Microsoft 365 Defender portal (Email & collaboration > Policies & rules > Threat policies > Email authentication settings > DKIM), open this domain and switch "Sign messages for this domain with DKIM signatures" ON. Only a person can do this step.',
    targets: () => [{ type: 'CNAME', name: 'selector1._domainkey' }, { type: 'CNAME', name: 'selector2._domainkey' }],
    plan: (c, read) => {
      if (!c.microsoft || !c.tenantInitial) return []
      const out: Change[] = []
      for (const sel of ['selector1', 'selector2'] as const) {
        const name = `${sel}._domainkey`, cur = read('CNAME', name), want = dkimTarget(c.domain, sel, c.tenantInitial)
        if (!cur.some(v => v.replace(/\.$/, '').toLowerCase() === want.toLowerCase())) out.push({ type: 'CNAME', name, before: cur, after: [want] })
      }
      return out
    },
  },
}

/** What the last check saw (email_dns_checks.raw), shaped as a reader. DKIM CNAMEs are known only as "found/not found", so a found selector reads as already correct. */
export function readerFromCheck(raw: { spf?: string[]; dmarc?: string[]; dkim?: Record<string, string[]> }, c: FixCtx): Read {
  return (type, name) => {
    if (type === 'TXT' && name === '@') return raw.spf ?? []
    if (type === 'TXT' && name === '_dmarc') return raw.dmarc ?? []
    const m = /^(selector[12])\._domainkey$/.exec(name)
    if (type === 'CNAME' && m && raw.dkim?.[m[1]]?.length && c.tenantInitial) return [dkimTarget(c.domain, m[1] as 'selector1' | 'selector2', c.tenantInitial)]
    return []
  }
}
export type Proposal = { key: FixKey; label: string; why: string; risk: FixDef['risk']; autoAllowed: boolean; humanAfter?: string; changes: Change[] }

/** The fixes that would improve this domain, from the last check. Only ones that actually change something are returned. */
export function proposeFixes(c: FixCtx, raw: { spf?: string[]; dmarc?: string[]; dkim?: Record<string, string[]> }): Proposal[] {
  const read = readerFromCheck(raw, c), out: Proposal[] = []
  for (const f of Object.values(FIXES)) {
    const changes = f.plan(c, read).filter(ch => !unchanged(ch))
    if (changes.length) out.push({ key: f.key, label: f.label, why: f.why, risk: f.risk, autoAllowed: f.autoAllowed && c.kind === 'outreach', humanAfter: f.humanAfter, changes })
  }
  return out
}
/** One plain-language line per changed record, for alerts and the review screen. */
export const describeChange = (c: Change) => `${c.type} record "${c.name}"${c.name === '@' ? ' (the domain itself)' : ''}: ${c.before.length ? `change it to` : 'add'} ${c.after.filter(a => !c.before.includes(a)).join(' and ')}`
