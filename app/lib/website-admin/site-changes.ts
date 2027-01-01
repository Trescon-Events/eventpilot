import { attrs, datesIn, isCode, parsePage, type PageFacts } from './seo-audit-parse'
import { decodeEntities } from './crawl'
import { relPath } from './scope'
import { formIdsIn } from './site-forms'

/* "Changes": what the team changed on a website, and what is left to do about it. EventPilot remembers how every page looked (a snapshot), compares it with the page now, decides what kind of
   change it was and lists only the steps that kind needs. Pure: the network part is site-changes-store.ts, so every rule here is unit-tested. Nothing here changes a website.
   Pages are compared by what they contain, never by their raw code: some of our websites send slightly different code on every visit. */

export type PageSnap = {
  path: string; title: string; description: string; noindex: boolean; canonical: string | null; ogImage: boolean; viewport: boolean; article: boolean; ldBroken: boolean
  h2: string[]; lines: string[]; links: string[]; imgs: string[]; media: string[]; noAlt: number; ld: string[]; files: string[]; hosts: string[]; forms: string[]; danger: string[]; gtm: string[]; consent: string[]; inSitemap: boolean
}
export type Snaps = Record<string, PageSnap>       // key = the address with a last "/"
export type Said = Record<string, { value: string; by: string; at: string }>
export type Kind = 'new' | 'gone' | 'section' | 'added' | 'fact' | 'small' | 'big'
export type Fact = { type: 'amount' | 'date' | 'place' | 'name'; from: string; to: string; page: string }
export type Item = { id: string; text: string; page?: string; href?: string; fix: string; approver?: true; fixed?: true }      // fixed = cannot be waved through with "Fine as it is"
export type Ask = { id: string; text: string; options: { value: string; label: string }[] }
export type Step = { key: string; title: string; state: 'ok' | 'todo'; note: string; items: Item[]; ask?: Ask; tool?: 'meta' | 'redirect' }
export type Card = {
  id: string; kind: Kind; title: string; pages: string[]; what: string[]; at: string; status: 'open' | 'done'; steps: Step[]; said: Said
  facts?: Fact[]; adds?: Added[]; lines?: string[]; parts?: string[]; hid?: string[]; alts?: string[];        // parts = links and pictures that are new; hid = pages that turned themselves off for Google; alts = pages with more undescribed pictures than before
  movedTo?: string | null; meta?: { title: string; description: string; at: string }
  by?: string | null; told?: string; taskId?: string; doneAt?: string; doneBy?: string
}
export type Added = { type: 'form' | 'host' | 'file' | 'danger'; id: string; page: string; count: number }

const sl = (p: string) => (/\.[a-z0-9]{2,5}$/i.test(p) || p.endsWith('/') ? p : p + '/')
export const keyOf = sl
const short = (s: string, n = 90) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
const words = (l: string[]) => l.join(' ').split(/\s+/).filter(Boolean).length
const uniq = <T>(a: T[]) => [...new Set(a)]
const many = (n: number, one: string, more = one + 's') => `${n} ${n === 1 ? one : more}`

/* ---- one page, reduced to what matters ---- */
const FILE = /\.(pdf|docx?|xlsx?|pptx?|csv|zip|rar|7z|exe|msi|dmg|apk|bat|scr|jar|js|vbs)$/i
export const RISKY_FILE = /\.(exe|msi|dmg|apk|bat|scr|jar|vbs|zip|rar|7z)$/i
/** Keys that must never be readable in a page. Only the kind is kept, never the value. Google's public "AIza" keys are left out: those are meant to be in pages. */
const SECRETS: [RegExp, string][] = [[/\bpat-(?:na|eu)\d-[0-9a-f-]{30,}/i, 'a HubSpot key'], [/\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{24,}/, 'an AI service key'], [/\bsk_live_[A-Za-z0-9]{16,}/, 'a payment key'], [/\bAKIA[0-9A-Z]{16}\b/, 'an Amazon key'], [/\bgh[pousr]_[A-Za-z0-9]{30,}/, 'a GitHub key'], [/\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}/, 'an email service key'], [/-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/, 'a private key']]
export const secretsIn = (text: string) => SECRETS.filter(([re]) => re.test(text)).map(([, name]) => `secret:${name}`)
const FORM_HOSTS = /(^|\.)(hsforms\.(com|net)|hubspot\.com|hs-sites\.com)$/

const plain = (h: string) => decodeEntities(h.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
/** The text a visitor reads, one entry per paragraph, heading, list item or button. Menu, header and footer are the same on every page, so only the home page (whole) keeps them: one change there is one change. */
export function linesOf(html: string, whole = false): string[] {
  let h = html.replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, ' ')
  if (!whole) { h = h.replace(/<(nav|header|footer|form)\b[\s\S]*?<\/\1>/gi, ' '); h = h.match(/<main\b[\s\S]*<\/main>/i)?.[0] ?? h }
  return h.replace(/^[\s\S]*?<body\b[^>]*>/i, '').split(/<br\s*\/?>|<\/?(?:p|div|li|ul|ol|h[1-6]|tr|td|th|table|section|article|aside|header|footer|nav|main|figure|figcaption|blockquote|button|dt|dd|summary|details|label|option)\b[^>]*>/i).map(plain).filter(l => /[\p{L}\p{N}]/u.test(l))
}

export function snapOf(html: string, o: { url: string; xRobots: string | null; inSitemap: boolean; whole?: boolean; facts?: PageFacts }): PageSnap {
  const at = new URL(o.url), f = o.facts ?? parsePage(html, o.xRobots), host = at.hostname.replace(/^www\./, '')
  const code = html.replace(/<!--[\s\S]*?-->/g, ' '), body = code.replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>/gi, ' ')
  const tags = (src: string, name: string) => [...src.matchAll(new RegExp(`<${name}\\b(?:"[^"]*"|'[^']*'|[^>"'])*>`, 'gi'))].map(m => attrs(m[0]))
  const to = (h: string | undefined) => { try { const u = new URL((h ?? '').trim(), at); return /^https?:$/.test(u.protocol) ? u : null } catch { return null } }
  const mine = (u: URL) => u.hostname.replace(/^www\./, '') === host
  const links: string[] = [], files: string[] = []
  for (const h of f.links) { const u = to(h); if (!u || u.pathname.startsWith('/cdn-cgi/')) continue; if (FILE.test(u.pathname)) files.push(mine(u) ? u.pathname : u.origin + u.pathname); else if (mine(u)) links.push(u.pathname) }
  const hosts = [...tags(code, 'script'), ...tags(body, 'iframe')].map(a => to(a.src)).filter((u): u is URL => !!u && !mine(u)).map(u => u.hostname)
  // Pictures and videos, however they are put on the page: also those loaded later, for phones only, or as a background.
  const pics = [...['img', 'video', 'source', 'audio'].flatMap(t => tags(body, t)).flatMap(a => [a.src, a['data-src'], a.poster, ...(a.srcset ?? a['data-srcset'] ?? '').split(/,\s+/).map(x => x.trim().split(/\s+/)[0])]), ...tags(body, 'iframe').map(a => a.src ?? a['data-src']), ...[...html.matchAll(/background(?:-image)?\s*:[^;{}"]{0,80}?url\(\s*(?:&quot;|&#39;|["'])?([^"')&]+)/gi)].map(m => m[1])].filter(Boolean).map(to).filter((u): u is URL => !!u)
  const danger = secretsIn(code)
  for (const a of tags(body, 'form')) { const u = a.action ? to(a.action) : null; if (u && !mine(u) && !FORM_HOSTS.test(u.hostname)) danger.push(`formto:${u.hostname}`) }
  const inputs = tags(body, 'input')
  if (inputs.some(a => (a.type ?? '').toLowerCase() === 'password')) danger.push('password')
  if (inputs.some(a => /^cc-/.test(a.autocomplete ?? '') || /card.?(number|no)\b|\bcvv\b|\bcvc\b/i.test(`${a.name ?? ''} ${a.id ?? ''}`))) danger.push('card')
  if (at.protocol === 'https:' && [...tags(code, 'script'), ...tags(body, 'iframe'), ...tags(body, 'img')].some(a => /^http:\/\//i.test(a.src ?? ''))) danger.push('http')
  return {
    path: at.pathname, title: f.title.trim(), description: f.description, noindex: !!f.noindex, canonical: f.canonical, ogImage: f.ogImage, ldBroken: f.ldBroken,
    viewport: tags(body, 'meta').some(a => (a.name ?? '').toLowerCase() === 'viewport'), article: f.ldTypes.some(t => /(Article|Posting)$/.test(t)),
    h2: [...body.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)].map(m => short(plain(m[1]), 120)).filter(Boolean).slice(0, 400),
    lines: linesOf(code, o.whole).map(l => l.slice(0, 600)).slice(0, 2500),
    links: uniq(links).slice(0, 600), imgs: uniq(pics.filter(mine).map(u => u.pathname + u.search)).slice(0, 800), media: uniq(pics.filter(u => !mine(u)).map(u => u.origin + u.pathname)).slice(0, 300), ld: uniq(f.ldEvents.flatMap(e => [e.start, e.end]).filter((d): d is string => !!d)),
    noAlt: tags(body, 'img').filter(a => !('alt' in a) || isCode(a.alt)).length,
    files: uniq(files).slice(0, 200), hosts: uniq(hosts), forms: formIdsIn(code), danger: uniq(danger),
    gtm: uniq(code.match(/GTM-[A-Z0-9]{4,10}/g) ?? []).sort(), consent: uniq(tags(code, 'script').map(a => a.src ?? '').filter(s => /consent|\/_site\/setup\.js/i.test(s)).map(s => s.split('?')[0])).sort(), inSitemap: o.inSitemap,
  }
}

/* ---- facts that matter everywhere ---- */
const CUR = '(?:US\\$|USD|AED|EUR|GBP|SGD|MYR|PHP|IDR|INR|SAR|RM|Rp\\.?|\\$|€|£|₱|₹)'
const AMOUNT = new RegExp(`${CUR}\\s?\\d[\\d,]*(?:\\.\\d+)?(?:\\s?(?:k|m|bn?|million|billion)\\b)?|\\b\\d[\\d,]*(?:\\.\\d+)?\\s?(?:USD|AED|EUR|GBP|SGD|MYR|PHP|IDR|INR|SAR)\\b`, 'gi')
/** One spelling per amount, so "USD 1,200", "US$1200" and "$1,200" are the same price. */
export const sameAmount = (s: string) => { const n = s.replace(/[^\d.]/g, '').replace(/\.$/, '').replace(/\.0+$/, ''), unit = s.match(/(k|m|bn?|million|billion)\s*$/i)?.[1]?.[0].toLowerCase() ?? '', c = s.toUpperCase().replace(/[\d.,\s]/g, ''); return `${/US|^\$|^[KMB]?\$/.test(c) ? 'USD' : c.match(/AED|EUR|€|GBP|£|SGD|MYR|RM|PHP|₱|IDR|RP|INR|₹|SAR/)?.[0].replace('€', 'EUR').replace('£', 'GBP').replace('RM', 'MYR').replace('₱', 'PHP').replace('RP', 'IDR').replace('₹', 'INR') ?? ''}${n}${unit}` }
export function amountsIn(lines: string[]): Map<string, string> { const out = new Map<string, string>(); for (const l of lines) for (const m of l.matchAll(AMOUNT)) { const k = sameAmount(m[0]); if (!out.has(k)) out.set(k, m[0].trim()) } return out }
const dayMap = (lines: string[]) => new Map(datesIn(lines.join('\n')).map(d => [d.iso, d.raw]))

/** What left and what came, as multisets, so moving a line around is no change. */
export function lineDiff(a: string[], b: string[]): { added: string[]; removed: string[] } {
  const n = new Map<string, number>(); for (const l of a) n.set(l, (n.get(l) ?? 0) + 1)
  const added: string[] = []; for (const l of b) { const c = n.get(l) ?? 0; if (c) n.set(l, c - 1); else added.push(l) }
  return { added, removed: [...n].flatMap(([l, c]) => Array<string>(c).fill(l)) }
}

export type EventNow = { name: string; place: string | null; start: string | null; end: string | null }
export function factsChanged(a: PageSnap, b: PageSnap, d: { added: string[]; removed: string[] }, ev: EventNow | null, isHome: boolean): Fact[] {
  const out: Fact[] = [], page = b.path
  const gone = amountsIn(d.removed), came = amountsIn(d.added), still = amountsIn(b.lines), had = amountsIn(a.lines)
  const from = [...gone].filter(([k]) => !still.has(k)), to = [...came].filter(([k]) => !had.has(k))
  if (from.length && to.length) from.slice(0, 6).forEach(([, raw], i) => out.push({ type: 'amount', from: raw, to: (to[i] ?? to[to.length - 1])[1], page }))
  if (!b.article) {                                                 // a date in an article is the article's own, not the event's
    const g = [...dayMap(d.removed)].filter(([k]) => !dayMap(b.lines).has(k)), c = [...dayMap(d.added)].filter(([k]) => !dayMap(a.lines).has(k))
    const about = (k: string) => isHome || k === ev?.start || k === ev?.end
    g.filter(([k]) => about(k) || c.some(([x]) => about(x))).slice(0, 3).forEach(([, raw], i) => { const n = c[i] ?? c[c.length - 1]; if (n) out.push({ type: 'date', from: raw, to: n[1], page }) })
  }
  const own = ev?.name.replace(/\s*\b20\d\d\b\s*/g, ' ').trim().toLowerCase(), names = (s: PageSnap) => [...s.lines, s.title].some(l => l.toLowerCase().includes(own!))
  if (isHome && own && own.length > 5 && names(a) && !names(b)) out.push({ type: 'name', from: ev!.name.replace(/\s*\b20\d\d\b\s*/g, ' ').trim(), to: short(b.title, 80), page })
  const place = ev?.place?.split(',')[0].trim()
  if (place && place.length > 3) { const has = (l: string[]) => l.some(x => x.toLowerCase().includes(place.toLowerCase())); if (has(a.lines) && !has(b.lines) && has(d.removed) && d.added.length) out.push({ type: 'place', from: place, to: short(d.added[0], 80), page }) }
  return out
}
/** The same value, however it is written: "$500" and "USD 500". */
export const factKey = (type: Fact['type'], v: string) => `${type}:${type === 'amount' ? sameAmount(v) : type === 'date' ? datesIn(v)[0]?.iso ?? v : v.toLowerCase()}`
const inText = (l: string[], f: Fact) => (f.type === 'amount' ? amountsIn(l).has(sameAmount(f.from)) : f.type === 'date' ? datesIn(l.join('\n')).some(d => d.iso === datesIn(f.from)[0]?.iso) : l.some(x => x.toLowerCase().includes(f.from.toLowerCase())))
/** Where a page still shows the old value: what visitors read, the title or description on Google, or the hidden event details for Google. */
const shows = (s: PageSnap, f: Fact): ('text' | 'google' | 'details')[] => [...(inText(s.lines, f) ? ['text' as const] : []), ...(inText([s.title, s.description], f) ? ['google' as const] : []), ...(f.type === 'date' && s.ld.includes(datesIn(f.from)[0]?.iso ?? '-') ? ['details' as const] : [])]

/* ---- what changed ---- */
export const isNewSection = (a: PageSnap, b: PageSnap, d: { added: string[]; removed: string[] }): string | null => {
  const h = lineDiff(a.h2, b.h2), list = b.h2.length > 25           // pages such as Speakers use a heading per person: one more person is no new section
  if (!list && b.h2.length > a.h2.length && h.added.length > h.removed.length) return h.added[h.added.length - 1]
  return !b.article && !list && words(d.added) >= 80 && words(d.added) - words(d.removed) >= 60 ? short(d.added.reduce((x, y) => (x.length && x.length < 70 ? x : y), ''), 70) : null
}
/** Forms, outside services, downloads and risky things that were not on the website before. */
export function addedThings(before: Snaps, after: Snaps, scripts: { forms: string[]; danger: string[] } = { forms: [], danger: [] }): Added[] {
  const out = new Map<string, Added>(), old = Object.values(before)
  const add = (type: Added['type'], get: (s: PageSnap) => string[]) => {
    const had = new Set(old.flatMap(get))
    for (const s of Object.values(after)) for (const id of get(s)) { if (had.has(id) || (type === 'host' && QUIET.test(id))) continue; const k = `${type}:${id}`, e = out.get(k); if (e) e.count++; else out.set(k, { type, id, page: s.path, count: 1 }) }
  }
  add('form', s => s.forms); add('host', s => s.hosts); add('file', s => s.files); add('danger', s => s.danger)
  for (const id of scripts.forms) if (!out.has(`form:${id}`)) out.set(`form:${id}`, { type: 'form', id, page: '', count: 0 })
  for (const id of scripts.danger) if (!out.has(`danger:${id}`)) out.set(`danger:${id}`, { type: 'danger', id, page: '', count: 0 })
  return [...out.values()]
}
const QUIET = /(^|\.)cloudflareinsights\.com$/             // added by Cloudflare itself, never by the team
const SERVICES: [RegExp, string][] = [[/(^|\.)(youtube(-nocookie)?\.com|ytimg\.com)$/, 'YouTube video'], [/(^|\.)vimeo\.com$/, 'Vimeo video'], [/(^|\.)(hsforms\.(net|com)|hubspot\.com|hs-scripts\.com)$/, 'HubSpot'], [/^(www|maps)\.google\.com$|(^|\.)googleapis\.com$/, 'Google (map or fonts)'], [/(^|\.)cloudflare\.com$/, 'Cloudflare']]
const TRACKERS = /(^|\.)(googletagmanager\.com|google-analytics\.com|doubleclick\.net|facebook\.(net|com)|clarity\.ms|licdn\.com|linkedin\.com|hotjar\.com|tiktok\.com|twitter\.com|ads-twitter\.com)$/
export const serviceName = (host: string) => SERVICES.find(([re]) => re.test(host))?.[1] ?? null

export type Draft = Pick<Card, 'kind' | 'title' | 'pages' | 'what'> & Partial<Pick<Card, 'facts' | 'adds' | 'lines' | 'parts' | 'hid' | 'alts' | 'movedTo'>>
export type Gone = { key: string; movedTo: string | null }
const PAGES_AT_ONCE = 6
export const VIDEO = /\.(mp4|webm|mov|m4v)(\?|$)/i
const file = (i: string) => i.split('?')[0].split('/').pop()

/** Compares two snapshots. gone = pages that really do not open any more (or lead elsewhere); pages that could not be read are not mentioned at all. */
export function findChanges(before: Snaps, after: Snaps, gone: Gone[], ev: EventNow | null, base: string, scripts?: { forms: string[]; danger: string[] }): Draft[] {
  const out: Draft[] = [], name = (p: string) => (sl(p) === base ? 'the home page' : relPath(base, p))
  const things = addedThings(before, after, scripts), used = new Set<Added>()
  const of = (pages: string[]) => things.filter(t => pages.includes(t.page) && t.count <= 3).map(t => { used.add(t); return t })
  const fresh = Object.keys(after).filter(k => !before[k] && !isMovedOnly(k, before)), small: { p: string; what: string[]; lines: string[]; parts: string[]; hid: boolean; alt?: boolean }[] = [], sections: { p: string; head: string; lines: string[]; what: string[]; parts: string[] }[] = [], facts: Fact[] = []
  for (const k of Object.keys(after)) {
    const a = before[k], b = after[k]; if (!a) continue
    const d = lineDiff(a.lines, b.lines), both = (s: PageSnap) => [...s.imgs, ...s.media], pics = both(b).filter(x => !both(a).includes(x)).length, off = both(a).filter(x => !both(b).includes(x)).length, what: string[] = []
    facts.push(...factsChanged(a, b, d, ev, k === base))
    const head = isNewSection(a, b, d), parts = [...b.links.filter(x => !a.links.includes(x)), ...b.imgs.filter(x => !a.imgs.includes(x))], hid = b.noindex && !a.noindex
    if (d.added.length || d.removed.length) what.push(d.added.length && d.removed.length ? `text changed: “${short(d.removed[0], 60)}” is now “${short(d.added[0], 60)}”${d.added.length > 1 ? `, and ${many(d.added.length - 1, 'more line')}` : ''}` : d.added.length ? `text added: “${short(d.added[0], 80)}”${d.added.length > 1 ? `, and ${many(d.added.length - 1, 'more line')}` : ''}` : `text removed: “${short(d.removed[0], 80)}”`)
    if (pics || off) what.push(pics ? `${many(pics, 'picture or video', 'pictures or videos')} added or replaced` : `${many(off, 'picture or video', 'pictures or videos')} removed`)
    if (a.title !== b.title || a.description !== b.description) what.push('title or description for Google changed')
    if (a.noindex !== b.noindex) what.push(b.noindex ? 'now hidden from Google' : 'now allowed on Google')
    if (a.links.join() !== b.links.join() && b.links.some(l => !a.links.includes(l)) && !what.length) what.push('links changed')
    if (head) sections.push({ p: b.path, head, lines: d.added, what, parts })
    if (head ? hid : what.length) small.push({ p: b.path, what: head ? ['now hidden from Google'] : what, lines: head ? [] : d.added, parts: head ? [] : parts, hid, alt: !head && b.noAlt > a.noAlt })
  }
  for (const g of gone) out.push({ kind: 'gone', title: g.movedTo ? `Page moved: ${name(before[g.key].path)}` : `Page removed: ${name(before[g.key].path)}`, pages: [before[g.key].path], movedTo: g.movedTo, lines: before[g.key].lines.slice(0, 200), what: [g.movedTo ? `${name(before[g.key].path)} now leads to ${g.movedTo}` : `${name(before[g.key].path)} (“${short(before[g.key].title, 70)}”) does not open any more`] })
  if (fresh.length + sections.length > PAGES_AT_ONCE * 2) {         // a large update would be a pile of cards nobody finishes: one card, judged as a whole
    const pages = [...fresh.map(k => after[k].path), ...sections.map(s => s.p)]
    out.push({ kind: 'big', title: `Large update: ${many(pages.length, 'page')}`, pages, adds: of(pages), lines: sections.flatMap(s => s.lines).slice(0, 400), what: [...fresh.map(k => `New page: ${name(after[k].path)}`), ...sections.map(s => `New section “${s.head}” on ${name(s.p)}`)] })
  } else {
    for (const k of fresh) out.push({ kind: 'new', title: `New page: ${name(after[k].path)}`, pages: [after[k].path], adds: of([after[k].path]), what: [`${name(after[k].path)} (“${short(after[k].title || 'no title', 70)}”)`] })
    for (const s of sections) out.push({ kind: 'section', title: `New section on ${name(s.p)}`, pages: [s.p], adds: of([s.p]), lines: s.lines.slice(0, 300), parts: s.parts, what: [`New: “${s.head}”`, ...s.what.filter(w => !w.startsWith('text'))] })
  }
  const same = new Map<string, Fact>(); for (const f of facts) { const k = factKey(f.type, f.from); if (!same.has(k)) same.set(k, f) }
  if (same.size) { const fs = [...same.values()].slice(0, 8); out.push({ kind: 'fact', title: fs.length === 1 ? `${NAME[fs[0].type]} changed: ${fs[0].from} to ${short(fs[0].to, 40)}` : `${many(fs.length, 'key fact')} changed`, pages: uniq(fs.map(f => f.page)), facts: fs, what: fs.map(f => `${NAME[f.type]}: “${f.from}” is now “${f.to}” on ${name(f.page)}`) }) }
  const rest = things.filter(t => !used.has(t))
  if (rest.length) out.push({ kind: 'added', title: rest.length === 1 ? ADDED[rest[0].type] : `${many(rest.length, 'new thing')} on the website to check`, pages: uniq(rest.map(t => t.page).filter(Boolean)), adds: rest, what: rest.slice(0, 20).map(t => `${ADDED[t.type]}${t.page ? ` on ${name(t.page)}${t.count > 1 ? ` and ${many(t.count - 1, 'other page')}` : ''}` : ''}`) })
  if (small.length) out.push({ kind: 'small', title: small.length === 1 ? `Small change on ${name(small[0].p)}` : `Small changes on ${small.length} pages`, pages: small.map(s => s.p), lines: small.flatMap(s => s.lines).slice(0, 400), parts: uniq(small.flatMap(s => s.parts)), hid: small.filter(s => s.hid).map(s => s.p), alts: small.filter(s => s.alt).map(s => s.p), what: small.flatMap(s => s.what.map(w => `${name(s.p)}: ${w}`)).slice(0, 60) })
  return out
}
const isMovedOnly = (k: string, before: Snaps) => !!before[k.replace(/index\.html$/, '')] && /index\.html$/.test(k)
const NAME = { amount: 'Price or amount', date: 'Date', place: 'Venue', name: 'Event name' } as const
const ADDED = { form: 'New form', host: 'New outside service', file: 'New download', danger: 'Something risky' } as const

/** The current page most like one that is gone: first by its text (a renamed page), then by its address. */
export function closest(lines: string[], path: string, snaps: Snaps): string | null {
  const mine = new Set(lines.filter(l => l.length > 20)), parts = path.toLowerCase().split(/[/\-_]+/).filter(w => w.length > 3)
  let best = { score: 0, path: null as string | null }
  for (const s of Object.values(snaps)) {
    if (s.noindex) continue
    const text = mine.size ? s.lines.filter(l => mine.has(l)).length / mine.size : 0, addr = parts.length ? parts.filter(w => s.path.toLowerCase().includes(w)).length / parts.length : 0
    const score = Math.max(text > 0.4 ? 1 + text : 0, addr >= 0.5 ? addr : 0)
    if (score > best.score) best = { score, path: s.path }
  }
  return best.path
}

/* ---- the steps ---- */
export type Ctx = {
  base: string; origin: string; snaps: Snaps; now: string; event: EventNow | null
  dead: Record<string, number>                                            // addresses linked from the pages of the card that do not open
  heavy: Record<string, number>                                           // pictures and videos above the limit, in KB
  lost: string[]; unsure: number                                          // pictures that do not open; addresses that gave no answer
  wording: Record<string, { rule: string; message: string; match: string; fix?: string }[]>; numbers: string[]; guard: boolean
  forms: Record<string, { name: string; problems: string[] } | undefined> // only forms EventPilot has checked against the approved setup
  formRules: boolean                                                      // this website has an approved setup for forms to compare with
  unread: string[]; redirect: 'works' | 'missing' | null; console: string | null
}
const FINE = (id: string) => `fine:${id}`
export const openItems = (s: Step, said: Said) => s.items.filter(i => !said[FINE(i.id)])

export function stepsFor(card: Pick<Card, 'kind' | 'pages' | 'facts' | 'adds' | 'said' | 'movedTo' | 'meta' | 'hid' | 'alts'>, c: Ctx): Step[] {
  const { said } = card, steps: Step[] = [], name = (p: string) => (sl(p) === c.base ? 'the home page' : relPath(c.base, p)), url = (p: string) => c.origin + p
  const snap = (p: string): PageSnap | undefined => c.snaps[sl(p)], pages = card.pages.map(p => snap(p)).filter((s): s is PageSnap => !!s)
  const put = (s: Omit<Step, 'state'>) => steps.push({ ...s, state: s.items.some(i => !said[FINE(i.id)]) || (s.ask && !said[s.ask.id]) ? 'todo' : 'ok' })
  const all = Object.values(c.snaps), home = c.snaps[c.base]

  const seen = () => { if (c.unread.length) put({ key: 'unread', title: 'Pages EventPilot could not read', note: '', items: c.unread.slice(0, 10).map(p => ({ id: `unread:${p}`, text: `${name(p)} did not answer, so it was not checked.`, page: url(p), fix: 'Open the page. If it opens for you, press Check again in a few minutes. If not, tell the web team.', fixed: true })) }) }
  const wordingStep = () => {
    const items: Item[] = pages.flatMap(s => (c.wording[sl(s.path)] ?? []).slice(0, 10).map(w => ({ id: `word:${sl(s.path)}:${w.rule}:${w.match}`, text: `${name(s.path)}: ${w.message} (“${short(w.match, 80)}”)`, page: url(s.path), fix: w.fix ? `Suggested: ${w.fix}` : 'Correct the text on the website, then press Check again.' })))
    if (c.numbers.length) items.push({ id: `num:${c.numbers.join(',')}`, text: `${c.numbers.length === 1 ? 'This number is' : 'These numbers are'} not in the approved figures of the event: ${c.numbers.slice(0, 12).join(', ')}`, fix: 'Check each number with the person who gave it to you. Correct it on the website, or say it is fine.' })
    put({ key: 'words', title: 'Wording', note: !c.guard ? 'This event has no wording rules in EventPilot yet, so the text was not compared with any.' : items.length ? 'The text was compared with the approved wording and figures of the event.' : 'The text follows the approved wording.', items })
  }
  const partsStep = () => {
    const items: Item[] = []
    for (const s of pages) {
      for (const l of s.links) if (c.dead[l]) items.push({ id: `dead:${sl(s.path)}:${l}`, text: `${name(s.path)} links to ${name(l)}, which does not open.`, page: url(s.path), fix: 'Correct or remove the link, then press Check again.' })
      for (const i of s.imgs) if (c.heavy[i]) items.push({ id: `heavy:${i}`, text: `${name(s.path)}: ${VIDEO.test(i) ? 'the video' : 'the picture'} ${file(i)} is ${(c.heavy[i] / 1024).toFixed(1)} MB. The page opens slowly on phones.`, page: url(s.path), fix: VIDEO.test(i) ? 'Web team: save the video smaller (under 20 MB), or put it on YouTube.' : 'Save the picture smaller (under 1 MB, WebP or JPG) and replace it.' })
      for (const i of s.imgs) if (c.lost.includes(i)) items.push({ id: `lost:${sl(s.path)}:${i}`, text: `${name(s.path)}: ${VIDEO.test(i) ? 'the video' : 'the picture'} ${file(i)} does not open, so visitors see an empty place.`, page: url(s.path), fix: 'Upload the file again, or correct its name in the page. Then press Check again.' })
      if ((card.kind !== 'small' || card.alts?.includes(s.path)) && s.noAlt) items.push({ id: `alt:${sl(s.path)}:${s.noAlt}`, text: `${name(s.path)}: ${many(s.noAlt, 'picture has', 'pictures have')} no description. Google and screen readers cannot tell what they show.`, page: url(s.path), fix: 'Web team: add a short alt text to each picture.' })
      if (s.ldBroken) items.push({ id: `ld:${sl(s.path)}`, text: `${name(s.path)}: the hidden information for Google has an error, so Google ignores it.`, page: url(s.path), fix: 'Web team: correct the JSON-LD block.' })
    }
    if (c.unsure) items.push({ id: `unsure:${c.unsure}`, text: `${many(c.unsure, 'link or picture', 'links or pictures')} gave no answer, so ${c.unsure === 1 ? 'it was' : 'they were'} not checked.`, fix: 'Press Check again in a few minutes.' })
    put({ key: 'parts', title: 'Links and pictures', note: items.length ? '' : 'Every link to our own pages opens, and every picture is there and not too large. Links to other websites are not tested.', items: items.slice(0, 30) })
  }
  const safetyStep = () => {
    const items: Item[] = [], ok: string[] = []
    for (const t of card.adds ?? []) {
      const where = t.page ? ` on ${name(t.page)}${t.count > 1 ? ` and ${many(t.count - 1, 'other page')}` : ''}` : '', page = t.page ? url(t.page) : undefined, gone = t.page && snap(t.page) && !(t.type === 'form' ? snap(t.page)!.forms : t.type === 'host' ? snap(t.page)!.hosts : t.type === 'file' ? snap(t.page)!.files : snap(t.page)!.danger).includes(t.id)
      if (gone && t.count <= 1) continue                                   // taken off again
      const id = `${t.type}:${t.id}`
      if (t.type === 'danger') {
        const [what, x] = t.id.split(/:(.*)/)
        items.push(what === 'secret' ? { id, page, fixed: true, text: `Something that looks like ${x} can be read by anybody${where}.`, fix: 'Urgent. Tell the web team now: take it off the website and replace the key, because it must be treated as stolen.' }
          : what === 'password' ? { id, page, approver: true, text: `A field that asks for a password${where}.`, fix: 'Event websites should never ask for passwords. Ask the web team to remove it, unless an approver knows why it is there.' }
          : what === 'card' ? { id, page, approver: true, text: `A field that asks for card details${where}.`, fix: 'Card details may only be typed on the payment provider’s own page. Ask the web team to remove it.' }
          : what === 'http' ? { id, page, text: `A part of the page is loaded over an unprotected address (http)${where}.`, fix: 'Web team: change the address to https.' }
          : { id, page, approver: true, text: `A form${where} sends what people type to ${x}.`, fix: 'Ask who added it. Forms should be HubSpot forms, so that consent is recorded.' })
      } else if (t.type === 'form') {
        const f = c.forms[t.id]
        for (const p of f?.problems ?? []) items.push({ id: `formfix:${t.id}:${p}`, page, text: `Form “${f!.name}”: ${p}`, href: 'forms', fix: 'The Forms page explains how to correct it. Then press Check again.', fixed: true })
        if (c.formRules && !f) items.push({ id: `formask:${t.id}`, page, href: 'forms', text: `The new form${where} could not be compared with the approved setup.`, fix: 'Press Check again in a few minutes, or open Forms and check there.' })
        items.push({ id, page, text: `New form${f ? ` “${f.name}”` : ''}${where}.`, fix: `${c.formRules ? '' : 'EventPilot cannot compare the consent texts of forms on this website: check that they are the same as on the other forms. '}Send one test enquiry with your own email address. Check that the contact appears in HubSpot and that the enquiry email arrives.` })
      } else if (t.type === 'file') {
        const file = t.id.split('/').pop() ?? t.id
        items.push(RISKY_FILE.test(t.id) ? { id, page, approver: true, text: `A download of a kind that browsers warn about: ${file}${where}.`, fix: 'Offer a PDF instead, or let an approver confirm it.' } : { id, page, href: t.id.startsWith('/') ? url(t.id) : t.id, text: `New download: ${file}${where}.`, fix: 'Open the file. Check that it is the final version and holds no private contact details, prices or internal notes.' })
      } else {
        const s = serviceName(t.id)
        if (s) ok.push(`${s}${where}`)
        else items.push({ id, page, approver: true, text: `The website now loads something from ${t.id}${where}.`, fix: TRACKERS.test(t.id) ? 'This is a tracking service. It must be loaded through Google Tag Manager after cookie consent, and be on the approved list under Tracking. Ask the web team to move it.' : 'Ask the person who added it what it is for. If nobody knows, ask the web team to remove it today.' })
      }
    }
    if ((card.adds ?? []).length || card.kind === 'new' || card.kind === 'section' || card.kind === 'big') put({ key: 'safety', title: 'Security', note: items.length ? 'New forms, downloads and outside services are checked every time, however small the change is.' : ok.length ? `New here: ${ok.join(', ')}. This is a service we already trust.` : 'No new forms, downloads or outside services.', items })
  }
  const lookStep = () => put({ key: 'look', title: 'See it as a visitor', note: 'EventPilot cannot judge how a page looks. Open it on a computer and on your phone: no cut-off text, no overlapping parts, and every button works.', items: [], ask: { id: 'look', text: 'Does it look right on both?', options: [{ value: 'yes', label: 'Yes, it looks right' }] } })

  seen()
  if (card.kind === 'new' && pages[0]) {
    const s = pages[0], k = sl(s.path), g = said.google?.value, it: Item[] = []
    const linked = all.some(x => sl(x.path) !== k && x.links.some(l => sl(l) === k))
    if (g === 'show') {
      if (s.noindex) it.push({ id: 'noindex', fixed: true, text: 'The page tells Google not to show it.', page: url(s.path), fix: 'Web team: remove the “noindex” setting from this page.' })
      if (!s.inSitemap) it.push({ id: 'sitemap', fixed: true, text: 'The page is not in the sitemap, the list Google reads.', fix: 'Web team: add the page to the sitemap.' })
      if (!linked) it.push({ id: 'linked', text: 'No other page links to it, so visitors and Google can hardly find it.', fix: 'Add a link in the menu, the footer or a page about the same subject.' })
      if (s.canonical) { try { if (sl(new URL(s.canonical, url(s.path)).pathname) !== k) it.push({ id: 'canonical', fixed: true, text: 'The page names another page as its main version, so Google would show that one instead.', fix: 'Web team: set the canonical link to the page’s own address.' }) } catch { /* unreadable address: the SEO check reports it */ } }
    } else if (g === 'hide') {
      if (!s.noindex) it.push({ id: 'hide', fixed: true, text: 'Google may still show this page.', page: url(s.path), fix: 'Web team: add “noindex” to this page.' })
      if (s.inSitemap) it.push({ id: 'unlist', fixed: true, text: 'The page is in the sitemap, the list Google reads.', fix: 'Web team: take the page out of the sitemap.' })
    }
    put({ key: 'google', title: 'On Google or not', note: g === 'show' ? 'Meant for Google.' : g === 'hide' ? 'Meant to stay off Google.' : 'Most pages should be found. Thank-you pages, pages for one group only and unfinished pages should not.', items: it, ask: { id: 'google', text: 'Should people find this page on Google?', options: [{ value: 'show', label: 'Yes, show it' }, { value: 'hide', label: 'No, keep it off Google' }] } })
    if (g !== 'hide') metaStep(s, 'These two texts are what people see on Google and when they share the page.', 'Are the title and description right?')
    wordingStep(); partsStep()
    if (home) {
      const miss: Item[] = []
      if (home.gtm.some(x => !s.gtm.includes(x))) miss.push({ id: 'gtm', fixed: true, text: 'Visits to this page are not counted: the tracking code of the website is missing.', page: url(s.path), fix: 'Web team: add the same Google Tag Manager code as on the home page.' })
      if (home.consent.some(x => !s.consent.includes(x))) miss.push({ id: 'consent', fixed: true, text: 'The cookie banner is missing on this page.', page: url(s.path), fix: 'Web team: add the same cookie banner script as on the home page.' })
      if (!s.viewport) miss.push({ id: 'viewport', fixed: true, text: 'The page is not made for phones.', fix: 'Web team: add the viewport setting used on the other pages.' })
      if (!s.ogImage && home.ogImage) miss.push({ id: 'og', text: 'There is no picture for sharing on LinkedIn and WhatsApp.', fix: 'Web team: set a social image (og:image).' })
      put({ key: 'setup', title: 'Same setup as the other pages', note: miss.length ? 'Compared with the home page.' : `${[...(home.consent.length ? ['Cookie banner'] : []), ...(home.gtm.length ? ['visit counting'] : []), 'phone setting', 'sharing picture'].join(', ').replace(/^./, x => x.toUpperCase())}: the same as on the home page.`, items: miss })
    }
    safetyStep(); lookStep()
  }
  if (card.kind === 'section' && pages[0]) { metaStep(pages[0], 'The page now says more than before. Check that its title and description on Google still fit.', 'Do they still fit the page?'); wordingStep(); partsStep(); safetyStep(); lookStep() }
  if (card.kind === 'big') { wordingStep(); partsStep(); safetyStep(); put({ key: 'seo', title: 'Full SEO check', note: 'So many pages changed that the whole website should be checked at once.', items: [], ask: { id: 'seo', text: 'Open SEO, press Check now and go through the list. Done?', options: [{ value: 'yes', label: 'Yes, done' }] } }); lookStep() }
  if (card.kind === 'added') { safetyStep() }
  if (card.kind === 'small') {
    wordingStep(); partsStep()
    const hid = pages.filter(s => s.noindex && (card.hid ?? []).includes(s.path))
    if (hid.length) put({ key: 'hidden', title: 'Hidden from Google', note: '', items: hid.map(s => ({ id: `hid:${sl(s.path)}`, text: `${name(s.path)} now tells Google not to show it.`, page: url(s.path), fix: 'If that was not intended, ask the web team to remove “noindex”. Otherwise say it is fine.' })) })
  }
  if (card.kind === 'fact') {
    const fs = card.facts ?? [], it: Item[] = []
    put({ key: 'right', title: 'The new value', note: fs.map(f => `${NAME[f.type]}: ${f.from} → ${f.to}`).join('\n'), items: [], ask: { id: 'right', text: fs.length === 1 ? 'Is the new value correct?' : 'Are the new values correct?', options: [{ value: 'yes', label: 'Yes, correct' }] } })
    for (const f of fs) for (const s of all) for (const w of shows(s, f)) it.push({ id: `old:${f.type}:${f.from}:${sl(s.path)}${w === 'text' ? '' : `:${w}`}`, page: url(s.path),
      text: w === 'text' ? `${name(s.path)} still shows ${f.from}.` : w === 'google' ? `The title or description of ${name(s.path)} on Google still says ${f.from}.` : `The hidden event details for Google on ${name(s.path)} still say ${f.from}.`,
      fix: w === 'text' ? `Change it to ${f.to}, or say it is fine if it means something else there.` : w === 'google' ? `Open SEO, find the page and write ${f.to}.` : 'Web team: change the date in the event details (structured data) of the page.', ...(w === 'google' ? { href: 'seo' } : {}) })
    put({ key: 'places', title: 'Everywhere else', note: it.length ? 'EventPilot looked for the old value on every page.' : 'The old value is gone from every page, from the titles and descriptions on Google, and from the event details.', items: it.slice(0, 40) })
    const off: Item[] = [], ds = fs.filter(f => f.type === 'date').map(f => datesIn(f.to)[0]?.iso).filter(Boolean)
    if (ds.length && c.event?.start && !ds.includes(c.event.start) && !ds.includes(c.event.end ?? '')) off.push({ id: `evdate:${ds.join()}:${c.event.start}:${c.event.end}`, text: `EventPilot has other event days: ${c.event.start}${c.event.end && c.event.end !== c.event.start ? ` to ${c.event.end}` : ''}.`, fix: 'If the event moved, ask the person who keeps the event in the Staff Portal to change the dates there. EventPilot, emails and the event details on Google follow from it.' })
    if (fs.some(f => f.type === 'place') && c.event?.place) off.push({ id: `evplace:${c.event.place}`, text: `EventPilot still has the venue “${c.event.place}”.`, fix: 'If the venue changed, change it in the event in EventPilot (public venue). Google is told the same.' })
    if (fs.some(f => f.type === 'name') && c.event) off.push({ id: `evname:${c.event.name}`, text: `EventPilot still has the name “${c.event.name}”.`, fix: 'If the event has a new name, ask the person who keeps the event in the Staff Portal to change it there.' })
    if (fs.some(f => f.type !== 'amount') && c.event) put({ key: 'event', title: 'The event in EventPilot', note: off.length ? 'The website and EventPilot should say the same.' : 'EventPilot has the same.', items: off })
  }
  if (card.kind === 'gone') {
    const p = card.pages[0], k = sl(p), g = said.gone?.value, it: Item[] = []
    if (c.snaps[k]) put({ key: 'back', title: 'The page is back', note: `${name(p)} opens again. Nothing to do.`, items: [] })
    else {
      if (c.redirect === 'works' || card.movedTo) put({ key: 'gone', title: 'Where the old address leads', note: `The old address leads to ${name(card.movedTo ?? said.to?.value ?? 'another page')}.`, items: [] })
      else {
        if (g === 'moved') it.push({ id: 'redirect', fixed: true, text: 'The old address does not lead anywhere yet.', page: url(p), fix: said.to ? `The redirect to ${said.to.value} is waiting for an approver or for the website to update (up to 10 minutes). Then press Check again.` : 'Choose the page below and send it.' })
        put({ key: 'gone', title: 'Where the old address leads', note: 'People still arrive at the old address from Google, emails and saved links. Without a new destination they see an error page.', items: it, tool: 'redirect', ask: { id: 'gone', text: 'What should happen with the old address?', options: [{ value: 'moved', label: 'Lead people to another page' }, { value: 'ended', label: 'Nothing: the page is gone for good' }] } })
      }
      const from = all.filter(s => s.links.some(l => sl(l) === k))
      put({ key: 'inbound', title: 'Links to the old page', note: from.length ? 'These pages still link to the old address.' : 'No page links to the old address any more.', items: from.slice(0, 30).map(s => ({ id: `in:${sl(s.path)}`, text: `${name(s.path)} links to ${name(p)}.`, page: url(s.path), fix: 'Change the link to the new page or remove it, then press Check again.' })) })
    }
  }
  return steps

  function metaStep(s: PageSnap, note: string, ask: string) {
    const m = card.meta, t = m?.title || s.title, d = m?.description || s.description, k = sl(s.path), it: Item[] = []
    const wait = m && !(s.title.includes(m.title) && s.description.includes(m.description)), late = wait && Date.parse(c.now) - Date.parse(m.at) > 2 * 3_600_000
    if (!t) it.push({ id: 'title-none', fixed: true, text: 'The page has no title.', fix: 'Write one below.' })
    else if (t.length < 20 || t.length > 70) it.push({ id: `title-len:${t.length}`, text: `The title has ${t.length} characters. Google shows about 60.`, fix: t.length > 70 ? 'Shorten it below.' : 'Say a little more below, for example with the event name.' })
    if (!d) it.push({ id: 'desc-none', fixed: true, text: 'The page has no description, so Google picks any text from it.', fix: 'Write one below.' })
    else if (d.length < 70 || d.length > 170) it.push({ id: `desc-len:${d.length}`, text: `The description has ${d.length} characters. Google shows about 155.`, fix: d.length > 170 ? 'Shorten it below.' : 'Say a little more below.' })
    const twin = all.find(x => sl(x.path) !== k && !x.noindex && ((t && x.title === t) || (d && x.description === d)))
    if (twin) it.push({ id: `twin:${sl(twin.path)}`, text: `${name(twin.path)} has the same ${twin.title === t ? 'title' : 'description'}. Google cannot tell the two apart.`, fix: 'Write a text of its own below.' })
    if (wait && !late) it.push({ id: 'wait', fixed: true, text: 'The new text is published, but the website does not show it yet.', fix: 'It takes up to 10 minutes. Press Check again then, or leave it: the daily check finishes this step by itself.' })
    if (late) it.push({ id: `late:${m.at}`, fixed: true, text: 'The website still shows the old title or description, more than two hours after it was published.', fix: 'Open SEO and look whether the change waits for approval. If not, tell the web team.' })
    put({ key: 'meta', title: 'Title and description on Google', note, items: it, tool: 'meta', ask: { id: 'meta', text: ask, options: [{ value: 'yes', label: 'Yes, they are right' }] } })
  }
}

export const cardDone = (steps: Step[]) => steps.every(s => s.state === 'ok')
export const leftTo = (steps: Step[]) => steps.filter(s => s.state === 'todo').length
/** Three days open and still waiting for a person: it becomes a task, once. */
export const needsTask = (c: Pick<Card, 'status' | 'at' | 'taskId'>, now: number) => c.status === 'open' && !c.taskId && now - Date.parse(c.at) >= 3 * 86_400_000
/** A website drawn by scripts shows EventPilot an empty page, so changes on it would go unnoticed. */
export const unreadable = (snaps: Snaps) => { const a = Object.values(snaps); return a.length > 0 && a.filter(s => words(s.lines) < 25).length > a.length / 2 }

/* ---- joining new changes with the cards that are still open ---- */
const merge = <T>(a: T[] | undefined, b: T[] | undefined, k: (x: T) => string = String) => [...new Map([...(a ?? []), ...(b ?? [])].map(x => [k(x), x])).values()]
export function joinCards(open: Card[], drafts: Draft[], gone: Gone[], make: (d: Draft) => Card): { cards: Card[]; fresh: Card[] } {
  const fresh: Card[] = [], own = (p: string) => open.find(c => c.status === 'open' && (c.kind === 'new' || c.kind === 'section') && keyOf(c.pages[0]) === keyOf(p))
  const close = (c: Card, why: string) => { c.status = 'done'; c.doneAt = new Date().toISOString(); c.doneBy = 'EventPilot'; c.what = [...c.what, why] }
  for (const d of drafts) {
    if (d.kind === 'gone') {
      const c = own(d.pages[0]), was = open.find(x => x.status === 'open' && x.kind === 'gone' && keyOf(x.pages[0]) === keyOf(d.pages[0]))
      if (c) { close(c, 'The page was taken off the website again.'); if (c.kind === 'new') continue }
      if (was) { was.movedTo = d.movedTo; continue }
    } else if (d.kind === 'new' && open.some(c => c.status === 'open' && c.kind === 'gone' && keyOf(c.pages[0]) === keyOf(d.pages[0]))) continue      // it is back: its own card says so
    else if (d.kind === 'new' || d.kind === 'section') {
      const c = own(d.pages[0]); if (c) { delete c.said.look; if (d.kind === 'section') delete c.said.meta; c.what = merge(c.what, d.what); c.lines = merge(c.lines, d.lines).slice(-400); c.parts = merge(c.parts, d.parts); c.adds = merge(c.adds, d.adds, a => `${a.type}:${a.id}`); continue }
    } else if (d.kind === 'small' || d.kind === 'added') {
      if (d.kind === 'small') for (const p of d.pages) { const c = own(p); if (c) { if (d.lines?.length || d.parts?.length) delete c.said.look; c.lines = merge(c.lines, d.lines).slice(-400); c.parts = merge(c.parts, d.parts) } }
      const rest = d.kind === 'small' ? d.pages.filter(p => !own(p) || d.hid?.includes(p)) : d.pages; if (d.kind === 'small' && !rest.length) continue
      const c = open.find(x => x.status === 'open' && x.kind === d.kind)
      if (c) { c.pages = merge(c.pages, rest); c.what = merge(c.what, d.what).slice(-80); c.lines = merge(c.lines, d.lines).slice(-600); c.parts = merge(c.parts, d.parts); c.hid = merge(c.hid, d.hid); c.alts = merge(c.alts, d.alts); c.adds = merge(c.adds, d.adds, a => `${a.type}:${a.id}`); c.title = d.kind === 'small' ? (c.pages.length > 1 ? `Small changes on ${c.pages.length} pages` : c.title) : `${c.adds.length} new things on the website to check`; continue }
      d.pages = rest
    } else if (d.kind === 'fact') {
      const c = open.find(x => x.status === 'open' && x.kind === 'fact')
      if (c) {
        let other = false
        for (const f of d.facts ?? []) {
          const from = factKey(f.type, f.from), to = factKey(f.type, f.to)
          if (c.facts!.some(x => factKey(x.type, x.from) === from && factKey(x.type, x.to) === to)) continue      // the same change, now made on another page too
          other = true
          const e = c.facts!.find(x => factKey(x.type, x.to) === from)
          if (e && factKey(e.type, e.from) === to) { c.facts = c.facts!.filter(x => x !== e); continue }          // changed back
          if (e) e.to = f.to
          c.facts = merge(c.facts, [f], x => factKey(x.type, x.from))
        }
        if (other) delete c.said.right
        c.pages = merge(c.pages, d.pages); c.what = merge(c.what, d.what); if (c.facts!.length > 1) c.title = `${c.facts!.length} key facts changed`
        if (!c.facts!.length) close(c, 'The old value was put back.')
        continue
      }
    }
    fresh.push(make(d))
  }
  for (const c of open) if (c.status === 'open' && c.kind === 'section' && gone.some(g => g.key === keyOf(c.pages[0]))) close(c, 'The page was taken off the website.')
  return { cards: [...open, ...fresh], fresh }
}
