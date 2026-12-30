import { decodeEntities, visibleText } from './crawl'

/* Reads one web page's HTML into the facts the event-site audit needs. Pure: no network. The HTML is untrusted data and is only ever measured, never followed or rendered. */

export type LdEvent = { name: string; start: string | null; end: string | null }
export type PageFacts = {
  title: string; description: string; h1: string[]; canonical: string | null; noindex: 'page' | 'header' | null; ogImage: boolean
  ldTypes: string[]; ldEvents: LdEvent[]; ldBroken: boolean; imagesNoAlt: number; imagesCodeAlt: number; images: number; links: string[]; text: string
}

export function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of tag.replace(/^<\w+/, '').matchAll(/([a-zA-Z][\w:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    const k = m[1].toLowerCase()
    if (!(k in out)) out[k] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '')
  }
  return out
}

const isEventType = (t: unknown) => (Array.isArray(t) ? t : [t]).some(x => typeof x === 'string' && /^(https?:\/\/schema\.org\/)?(\w*Event|Festival)$/.test(x))
/** A description that is really a file name: "1792516207717 fe9843c4 c0a0", "IMG_2031", "logo-final.png". */
export const isCode = (alt: string) => /\.(png|jpe?g|webp|svg|gif)$/i.test(alt.trim()) || /^(img|dsc|image|screenshot)[\s_-]*\d+/i.test(alt.trim()) || /\d{8,}|\b[0-9a-f]{8}[\s-][0-9a-f]{4}[\s-][0-9a-f]{4}\b/i.test(alt)
const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null)

export function parsePage(html: string, xRobots: string | null): PageFacts {
  const ldTypes = new Set<string>(); const ldEvents: LdEvent[] = []; let ldBroken = false
  const walk = (x: unknown, depth = 0) => {
    if (depth > 12) return
    if (Array.isArray(x)) { x.forEach(v => walk(v, depth + 1)); return }
    if (!x || typeof x !== 'object') return
    const o = x as Record<string, unknown>
    for (const t of Array.isArray(o['@type']) ? o['@type'] : [o['@type']]) if (typeof t === 'string') ldTypes.add(t.replace(/^https?:\/\/schema\.org\//, ''))
    if (isEventType(o['@type'])) ldEvents.push({ name: String(o.name ?? '').slice(0, 200), start: day(o.startDate), end: day(o.endDate) })
    Object.values(o).forEach(v => walk(v, depth + 1))
  }
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (!/application\/ld\+json/i.test(m[1])) continue
    try { walk(JSON.parse(m[2])) } catch { ldBroken = true }
  }
  const body = html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>/gi, ' ')
  const tags = (name: string) => [...body.matchAll(new RegExp(`<${name}\\b(?:"[^"]*"|'[^']*'|[^>"'])*>`, 'gi'))].map(m => attrs(m[0]))
  const metas = tags('meta')
  const meta = (n: string) => metas.find(a => (a.name ?? a.property ?? '').toLowerCase() === n)?.content ?? ''
  const imgs = tags('img')
  // One phrase on ten or more different pictures ("Partner logo") names none of them.
  const bySame = new Map<string, Set<string>>(); for (const a of imgs) if (a.alt) bySame.set(a.alt, (bySame.get(a.alt) ?? new Set()).add(a.src ?? ''))
  const vague = (alt: string) => isCode(alt) || (bySame.get(alt)?.size ?? 0) >= 10
  const text = (s: string) => decodeEntities(s.replace(/<[^>]+>/g, ' '))
  return {
    title: text(body.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? ''), description: meta('description').trim(),
    h1: [...body.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map(m => text(m[1])),
    canonical: tags('link').find(a => (a.rel ?? '').toLowerCase().split(/\s+/).includes('canonical'))?.href ?? null,
    noindex: /noindex|\bnone\b/i.test(`${meta('robots')} ${meta('googlebot')}`) ? 'page' : /noindex|\bnone\b/i.test(xRobots ?? '') ? 'header' : null,
    ogImage: !!meta('og:image'), ldTypes: [...ldTypes], ldEvents, ldBroken,
    images: imgs.length, imagesNoAlt: imgs.filter(a => !('alt' in a)).length, imagesCodeAlt: imgs.filter(a => vague(a.alt ?? '')).length,
    links: [...new Set(tags('a').map(a => (a.href ?? '').trim()).filter(Boolean))], text: visibleText(html),
  }
}

/* ---- robots.txt ---- */
type Group = { agents: string[]; rules: { allow: boolean; path: string }[] }
export function parseRobots(txt: string): Group[] {
  const groups: Group[] = []; let cur: Group | null = null; let inAgents = false
  for (const raw of txt.split(/\r?\n/)) {
    const m = raw.replace(/#.*/, '').match(/^\s*([A-Za-z-]+)\s*:\s*(.*?)\s*$/); if (!m) continue
    const k = m[1].toLowerCase()
    if (k === 'user-agent') { if (!cur || !inAgents) { cur = { agents: [], rules: [] }; groups.push(cur) } cur.agents.push(m[2].toLowerCase()); inAgents = true }
    else if (k === 'allow' || k === 'disallow') { inAgents = false; if (cur && m[2]) cur.rules.push({ allow: k === 'allow', path: m[2] }) }
  }
  return groups
}
/** Google's rule: the group naming the robot wins over '*'; inside it the longest matching rule wins, and Allow wins a tie. */
export function robotsAllows(groups: Group[], agent: string, path: string): boolean {
  const named = groups.filter(g => g.agents.includes(agent.toLowerCase()))
  const rules = (named.length ? named : groups.filter(g => g.agents.includes('*'))).flatMap(g => g.rules)
  let best = { len: -1, allow: true }
  for (const r of rules) {
    const re = new RegExp('^' + r.path.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\$(?!$)/g, '\\$'))
    if (re.test(path) && (r.path.length > best.len || (r.path.length === best.len && r.allow))) best = { len: r.path.length, allow: r.allow }
  }
  return best.allow
}

/* ---- _redirects (Cloudflare Pages) ---- */
export function parseRedirects(txt: string): { from: string; to: string; code: number }[] {
  const out: { from: string; to: string; code: number }[] = []
  for (const l of txt.split(/\r?\n/)) {
    const p = l.trim().split(/\s+/)
    if (p.length < 2 || p[0].startsWith('#') || !p[0].startsWith('/')) continue
    out.push({ from: p[0], to: p[1], code: Number(p[2] ?? 302) })
  }
  return out
}

/* ---- dates written in a page ---- */
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const M = '(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)'
/** Full dates only ("9 December 2025", "12-13 May 2025", "May 13, 2025"); for a range the LAST day. Position included so a caller can look around it. */
export function datesIn(text: string): { iso: string; at: number; end: number; raw: string }[] {
  const out: { iso: string; at: number; end: number; raw: string }[] = []
  const add = (d: string, mon: string, y: string, m: RegExpMatchArray) => {
    const mi = MONTHS.findIndex(x => x.startsWith(mon.toLowerCase().slice(0, 3))); const dd = Number(d)
    if (mi < 0 || dd < 1 || dd > 31) return
    out.push({ iso: `${y}-${String(mi + 1).padStart(2, '0')}-${String(dd).padStart(2, '0')}`, at: m.index ?? 0, end: (m.index ?? 0) + m[0].length, raw: m[0].replace(/\s+/g, ' ') })
  }
  for (const m of text.matchAll(new RegExp(`\\b(?:\\d{1,2}(?:st|nd|rd|th)?\\s*(?:-|–|—|to|and|&)\\s*)?(\\d{1,2})(?:st|nd|rd|th)?\\s+${M}\\.?,?\\s+(20\\d\\d)`, 'gi'))) add(m[1], m[2], m[3], m)
  for (const m of text.matchAll(new RegExp(`\\b${M}\\.?\\s+(?:\\d{1,2}(?:st|nd|rd|th)?\\s*(?:-|–|—|to|and|&)\\s*)?(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(20\\d\\d)`, 'gi'))) add(m[2], m[1], m[3], m)
  return out
}
