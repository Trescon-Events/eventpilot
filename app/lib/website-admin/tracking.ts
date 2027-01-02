import { getUrl } from './crawl'

/* Tracking manager, part 1: WHAT THE SITE LOADS vs WHAT IS APPROVED. The DFS site loads one Google Tag Manager container (only after the visitor accepts cookies); every tag lives inside it.
   A container's compiled file is public (googletagmanager.com/gtm.js?id=...), so we can list what it would run, with no browser and without a cookie banner. This module reads it
   (read-only), compares with the approved register the team keeps in Website Admin, and reports differences. It changes nothing on the site. */

export type TagType = 'gtm' | 'ga4' | 'google_ads' | 'linkedin' | 'meta' | 'clarity' | 'hubspot' | 'other'
export type Consent = 'necessary' | 'analytics' | 'marketing'
export type ApprovedTag = { type: TagType; id: string; label: string; consent: Consent; note?: string }
export type Register = { tags: ApprovedTag[] }
export const EMPTY_REGISTER: Register = { tags: [] }
export const TAG_TYPES: { type: TagType; label: string; consent: Consent; hint: string; re: RegExp }[] = [
  { type: 'gtm', label: 'Tag Manager container', consent: 'analytics', hint: 'GTM-XXXXXXX', re: /^GTM-[A-Z0-9]{4,10}$/ },
  { type: 'ga4', label: 'Google Analytics 4', consent: 'analytics', hint: 'G-XXXXXXXXXX', re: /^G-[A-Z0-9]{8,12}$/ },
  { type: 'google_ads', label: 'Google Ads', consent: 'marketing', hint: 'AW-1234567890', re: /^AW-\d{6,12}$/ },
  { type: 'linkedin', label: 'LinkedIn Insight', consent: 'marketing', hint: 'partner ID, digits', re: /^\d{5,10}$/ },
  { type: 'meta', label: 'Meta (Facebook) pixel', consent: 'marketing', hint: 'pixel ID, digits', re: /^\d{10,20}$/ },
  { type: 'clarity', label: 'Microsoft Clarity', consent: 'analytics', hint: 'project ID', re: /^[a-z0-9]{8,12}$/ },
  { type: 'hubspot', label: 'HubSpot tracking', consent: 'marketing', hint: 'portal ID, digits', re: /^\d{5,10}$/ },
  { type: 'other', label: 'Other (named by the team)', consent: 'marketing', hint: 'host or ID', re: /^[A-Za-z0-9._:\/-]{3,80}$/ },
]
const clean = (s: unknown, max: number) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, max) : '')

export function validateRegister(input: unknown): { ok: true; value: Register } | { ok: false; error: string } {
  const list = (input as { tags?: unknown } | null)?.tags
  if (!Array.isArray(list)) return { ok: false, error: 'Register missing.' }
  if (list.length > 80) return { ok: false, error: 'Too many entries (max 80).' }
  const seen = new Set<string>(); const tags: ApprovedTag[] = []
  for (const t of list as Partial<ApprovedTag>[]) {
    const def = TAG_TYPES.find(d => d.type === t.type)
    if (!def) return { ok: false, error: 'Unknown tag type.' }
    const id = clean(t.id, 80), label = clean(t.label, 60)
    if (!def.re.test(id)) return { ok: false, error: `${def.label}: "${id.slice(0, 40)}" is not a valid ID (looks like ${def.hint}).` }
    if (label.length < 2 || /[<>]/.test(label)) return { ok: false, error: `${def.label} ${id}: give it a name of 2–60 characters (no < or >).` }
    if (t.consent !== 'necessary' && t.consent !== 'analytics' && t.consent !== 'marketing') return { ok: false, error: `${def.label} ${id}: choose a cookie category.` }
    const k = `${def.type}|${id}`
    if (seen.has(k)) return { ok: false, error: `${id} is listed twice.` }
    seen.add(k); const note = clean(t.note, 200)
    tags.push({ type: def.type, id, label, consent: t.consent, ...(note ? { note } : {}) })
  }
  return { ok: true, value: { tags } }
}

export type Found = { type: TagType; id: string; detail: string; direct?: true }      // direct = written straight into the page (scanWebsite only)
export type Scan = { scannedAt: string; containers: string[]; found: Found[]; customHtml: number; customHosts: string[]; paused: number; legacy: number; version: string | null; error?: string }

/** The object after `"resource":` in gtm.js (valid JSON); found by matching braces while skipping strings. */
function resourceOf(js: string): { version?: string; tags?: Record<string, unknown>[] } | null {
  const i = js.indexOf('"resource"'); if (i < 0) return null
  const start = js.indexOf('{', i); if (start < 0) return null
  let depth = 0, inStr = false
  for (let k = start; k < js.length; k++) {
    const c = js[k]
    if (inStr) { if (c === '\\') k++; else if (c === '"') inStr = false; continue }
    if (c === '"') inStr = true
    else if (c === '{') depth++
    else if (c === '}' && --depth === 0) { try { return JSON.parse(js.slice(start, k + 1)) } catch { return null } }
  }
  return null
}

export async function scanTracking(home: string): Promise<Scan> {
  const out: Scan = { scannedAt: new Date().toISOString(), containers: [], found: [], customHtml: 0, customHosts: [], paused: 0, legacy: 0, version: null }
  // 1) which container(s)? The home page, and the consent script that loads it after "Accept".
  const sources: string[] = []
  try { const r = await getUrl(home, 12000); if (r.ok) { const h = await r.text(); sources.push(h); for (const m of h.matchAll(/<script[^>]+src="([^"]*consent[^"]*\.js[^"]*)"/g)) { try { const c = await getUrl(new URL(m[1].replace(/&amp;/g, '&'), home).toString(), 12000); if (c.ok) sources.push(await c.text()) } catch { /* skip */ } } } } catch { /* below */ }
  if (!sources.length) return { ...out, error: 'The live site could not be read.' }
  const containers = [...new Set(sources.flatMap(s => s.match(/GTM-[A-Z0-9]{4,10}/g) ?? []))]
  out.containers = containers
  const add = (type: TagType, id: string, detail: string) => { const e = out.found.find(f => f.type === type && f.id === id); if (e) e.detail = detail; else out.found.push({ type, id, detail }) }
  for (const c of containers) add('gtm', c, 'Tag Manager container (loads after cookie consent)')

  // 2) what each container would run
  const counts = new Map<string, number>(); const hosts = new Set<string>()
  const bump = (k: string) => counts.set(k, (counts.get(k) ?? 0) + 1)
  for (const c of containers) {
    let js = ''
    try { const r = await getUrl(`https://www.googletagmanager.com/gtm.js?id=${c}`, 20000); if (r.ok) js = await r.text() } catch { /* below */ }
    const res = js ? resourceOf(js) : null
    if (!res?.tags) { out.error = `Could not read container ${c}.`; continue }
    out.version = res.version ?? null
    for (const t of res.tags) {
      const fn = String(t.function ?? '')
      if (fn === '__paused') { out.paused++; if (t.vtp_originalTagType === 'ua') out.legacy++; continue }
      if (fn === '__ua') { out.legacy++; continue }
      if (fn === '__gaawe' && typeof t.vtp_measurementIdOverride === 'string') bump('ga4|' + t.vtp_measurementIdOverride)
      else if (fn === '__googtag' && typeof t.vtp_tagId === 'string') { if (t.vtp_tagId.startsWith('G-')) bump('ga4|' + t.vtp_tagId); else if (t.vtp_tagId.startsWith('AW-')) bump('google_ads|' + t.vtp_tagId) }
      else if (fn === '__awct' && t.vtp_conversionId) bump('google_ads|AW-' + t.vtp_conversionId)
      else if (fn.startsWith('__cvt_') && t.vtp_partnerId) bump('linkedin|' + t.vtp_partnerId)
      else if (fn === '__html') {
        out.customHtml++
        const html = JSON.stringify(t.vtp_html ?? '')
        const fb = html.match(/facebook\.com\/tr\?id=(\d{10,20})/) ?? html.match(/fbq\(\\?['"]init\\?['"],\s*\\?['"](\d{10,20})/)
        if (fb) bump('meta|' + fb[1])
        const cl = html.match(/clarity\.ms\/tag\/([a-z0-9]{8,12})/i) ?? html.match(/clarity\\?["'],\s*\\?["']script\\?["'],\s*\\?["']([a-z0-9]{8,12})/i)
        if (cl) bump('clarity|' + cl[1].toLowerCase())
        const hsm = html.match(/hs-scripts\.com\/(\d{5,10})\.js/); if (hsm) bump('hubspot|' + hsm[1])
        for (const m of html.matchAll(/src=\\*["']((?:https?:)?\/\/[^"'\\\s]+)/g)) { try { hosts.add(new URL(m[1].startsWith('//') ? 'https:' + m[1] : m[1]).hostname) } catch { /* skip */ } }
      }
    }
  }
  const label: Record<string, string> = { ga4: 'tag(s) send data to this Analytics property', google_ads: 'Ads tag(s) / conversion(s)', linkedin: 'LinkedIn tag(s) / conversion(s)', meta: 'custom-code tag(s) load it', hubspot: 'custom-code tag(s) load it', clarity: 'custom-code tag(s) load it' }
  for (const [k, n] of counts) { const [type, id] = k.split('|'); add(type as TagType, id, `${n} ${label[type] ?? 'tag(s)'}`) }

  // 3) things the page itself loads directly (outside the container)
  const page = sources[0]
  const known = /googletagmanager\.com|google-analytics\.com|doubleclick\.net|facebook\.com|facebook\.net|clarity\.ms|hs-scripts\.com|hsforms\.net|hs-analytics\.net|hubspot\.com/
  for (const h of hosts) if (!known.test(h)) add('other', h, 'A custom-code tag loads a script from this host')
  const hs = page.match(/js\.hs-scripts\.com\/(\d{5,10})\.js/); if (hs) add('hubspot', hs[1], 'HubSpot tracking script on the page')
  out.customHosts = [...hosts].filter(h => !/googletagmanager\.com|google-analytics\.com|doubleclick\.net/.test(h)).sort().slice(0, 25)
  return out
}

/** Known tools written straight into a page, outside the container. They run before a visitor has chosen anything, so the website setup asks about them. Pure. */
export function pageTools(html: string): { type: TagType; id: string }[] {
  const q = `\\\\*["']`, find: [TagType, RegExp][] = [
    ['meta', new RegExp(`fbq\\(\\s*${q}init${q}\\s*,\\s*${q}?(\\d{10,20})`, 'g')], ['meta', /facebook\.com\/tr\?id=(\d{10,20})/g], ['ga4', /gtag\/js\?id=(G-[A-Z0-9]{8,12})/g], ['google_ads', /gtag\/js\?id=(AW-\d{6,12})/g],
    ['linkedin', new RegExp(`_linkedin_partner_id\\s*=\\s*${q}(\\d{5,10})`, 'g')], ['clarity', /clarity\.ms\/tag\/([a-z0-9]{8,12})/g], ['clarity', new RegExp(`${q}clarity${q}\\s*,\\s*${q}script${q}\\s*,\\s*${q}([a-z0-9]{8,12})`, 'g')], ['hubspot', /hs-scripts\.com\/(\d{5,10})\.js/g],
    ['gtm', /googletagmanager\.com\/(?:gtm\.js|ns\.html)\?id=(GTM-[A-Z0-9]{4,10})/g], ['gtm', new RegExp(`${q}dataLayer${q}\\s*,\\s*${q}(GTM-[A-Z0-9]{4,10})`, 'g')],
  ]
  return [...new Map(find.flatMap(([type, re]) => [...html.matchAll(re)].map(m => [`${type}|${m[1]}`, { type, id: m[1] }] as const))).values()]
}
export const DIRECT = 'Written straight into the page, so it runs before the visitor has agreed'
/** For websites that went through the guided setup: the container, and the home page itself. Other websites keep scanTracking, so nobody gets alerts about tools that were there before. */
export async function scanWebsite(home: string): Promise<Scan> {
  const [scan, html] = await Promise.all([scanTracking(home), getUrl(home, 12000).then(r => (r.ok ? r.text() : '')).catch(() => '')]), direct = pageTools(html), is = (a: { type: TagType; id: string }) => (b: { type: TagType; id: string }) => a.type === b.type && a.id === b.id
  return { ...scan, found: [...scan.found.map((f): Found => (direct.some(is(f)) ? { ...f, detail: DIRECT, direct: true } : f)), ...direct.filter(t => !scan.found.some(is(t))).map((t): Found => ({ ...t, detail: DIRECT, direct: true }))] }
}

export type Verdict = { key: string; type: TagType; id: string; status: 'approved' | 'unapproved' | 'not_seen'; detail: string; label?: string; consent?: Consent }
/** Compare what the site loads with the approved register. */
export function compare(register: Register | null, scan: Scan): Verdict[] {
  const v: Verdict[] = []
  const approved = new Map((register?.tags ?? []).map(t => [`${t.type}|${t.id}`, t]))
  for (const f of scan.found) {
    const k = `${f.type}|${f.id}`; const a = approved.get(k)
    v.push({ key: k, type: f.type, id: f.id, detail: f.detail, status: a ? 'approved' : 'unapproved', label: a?.label, consent: a?.consent })
    approved.delete(k)
  }
  for (const [k, a] of approved) v.push({ key: k, type: a.type, id: a.id, detail: 'Not seen on the live site just now', status: 'not_seen', label: a.label, consent: a.consent })
  const order = { unapproved: 0, not_seen: 1, approved: 2 }
  return v.sort((x, y) => order[x.status] - order[y.status] || x.type.localeCompare(y.type))
}
