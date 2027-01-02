/* The SEO settings Website Admin manages for a site. Stored as a version snapshot (kind 'seo') and published as website-admin-overrides.json in the website's own repo (own-site.ts), where
   the next build applies it (titles, descriptions, manual redirects, Organization schema, link lists, bars and pop-ups). Validation is strict on purpose:
   the file is written to a production repo, so anything unexpected is rejected rather than cleaned up silently. */

import { sameJson } from './same-json'
import { SLOT_IDS, DFS_SLOTS, type FeaturedItem } from './featured-slots'

export type Banner = {
  id: string; name: string; type: 'bar' | 'popup'; enabled: boolean
  title?: string; text: string; button?: string; link?: string
  starts?: string; ends?: string                   // YYYY-MM-DD, Dubai time
  pages: 'all' | 'home' | string[]; dismiss_days: number; delay_s?: number
}

export type SeoOverrides = {
  pages: Record<string, { title?: string; description?: string }>
  redirects: { from: string; to: string; code: 301 | 302 }[]
  organization: null | { name: string; url: string; logo?: string; sameAs?: string[] }
  /** Featured links per slot (menus/footer), see featured-slots.ts. A slot that is absent keeps the site's own list. */
  featured: Record<string, FeaturedItem[]>
  /** Announcement bars and pop-ups. Marketing publishes these directly (no approver). Shown by managed-banners.js on the DFS site; dates are Dubai time. */
  banners: Banner[]
  /** Tell Google the event's name, days and place. The values always come from the event itself (Staff Portal), so they cannot be mistyped here. Only for websites on a shared domain. */
  event?: true
}
export const EMPTY_OVERRIDES: SeoOverrides = { pages: {}, redirects: [], organization: null, featured: {}, banners: [] }
export const OVERRIDES_FILE = 'website-admin-overrides.json'

const PATH_RE = /^\/(?!\/)[A-Za-z0-9\-_./]*$/      // not “//…”: a browser reads that as another website
const isHttps = (u: unknown) => { try { return typeof u === 'string' && new URL(u).protocol === 'https:' && u.length < 300 } catch { return false } }
const clean = (s: unknown, max: number) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** mine = set for a website on a shared domain (its router applies the settings, see site-setup.ts): which pages are this website's own. Its pages may be written without the last "/", and it has no menu lists or announcement bars here. */
export function validateOverrides(input: unknown, mine?: (path: string) => boolean): { ok: true; value: SeoOverrides } | { ok: false; error: string } {
  if (!input || typeof input !== 'object') return { ok: false, error: 'Settings missing.' }
  const i = input as Record<string, unknown>
  const pages: SeoOverrides['pages'] = {}
  for (const [path, v] of Object.entries((i.pages ?? {}) as Record<string, { title?: unknown; description?: unknown }>)) {
    if (!PATH_RE.test(path) || path.includes('..') || (!mine && !path.endsWith('/'))) return { ok: false, error: `Bad page path: ${path.slice(0, 80)}` }
    if (mine && !mine(path)) return { ok: false, error: `${path.slice(0, 80)} belongs to another website.` }
    const title = clean(v?.title, 120), description = clean(v?.description, 320)
    if (/[<>]/.test(title + description)) return { ok: false, error: `Page ${path}: "<" and ">" are not allowed in titles or descriptions.` }
    if (title || description) pages[path] = { ...(title ? { title } : {}), ...(description ? { description } : {}) }
  }
  if (Object.keys(pages).length > 300) return { ok: false, error: 'Too many pages (max 300).' }
  const redirects: SeoOverrides['redirects'] = []
  const froms = new Set<string>()
  for (const r of (Array.isArray(i.redirects) ? i.redirects : []) as { from?: unknown; to?: unknown; code?: unknown }[]) {
    const from = clean(r.from, 200), to = clean(r.to, 300), code = Number(r.code ?? 301)
    if (!PATH_RE.test(from) || from === '/') return { ok: false, error: `Bad redirect source: ${from.slice(0, 80)}` }
    if (!(PATH_RE.test(to) || isHttps(to))) return { ok: false, error: `Bad redirect target: ${to.slice(0, 80)}` }
    if (code !== 301 && code !== 302) return { ok: false, error: 'Redirect code must be 301 or 302.' }
    if (mine && !mine(from)) return { ok: false, error: `${from} belongs to another website, so it cannot be redirected here.` }
    if (from === to) return { ok: false, error: `Redirect ${from} points to itself.` }
    if (froms.has(from)) return { ok: false, error: `Two redirects from ${from}.` }
    froms.add(from); redirects.push({ from, to, code })
  }
  for (const r of redirects) if (froms.has(r.to)) return { ok: false, error: `Redirect chain: ${r.from} -> ${r.to} -> another redirect. Point it at the final page.` }
  if (redirects.length > 200) return { ok: false, error: 'Too many redirects (max 200).' }
  let organization: SeoOverrides['organization'] = null
  const o = i.organization as { name?: unknown; url?: unknown; logo?: unknown; sameAs?: unknown } | null
  if (o && (o.name || o.url)) {
    const name = clean(o.name, 120)
    if (!name || !isHttps(o.url)) return { ok: false, error: 'Organization needs a name and an https:// website address.' }
    if (o.logo && !isHttps(o.logo)) return { ok: false, error: 'Organization logo must be an https:// image address.' }
    const sameAs = (Array.isArray(o.sameAs) ? o.sameAs : []).map(x => clean(x, 300)).filter(Boolean)
    if (sameAs.some(u => !isHttps(u)) || sameAs.length > 15) return { ok: false, error: 'Social profile links must be https:// addresses (max 15).' }
    organization = { name, url: String(o.url), ...(o.logo ? { logo: String(o.logo) } : {}), ...(sameAs.length ? { sameAs } : {}) }
  }
  if (mine) return { ok: true, value: { pages, redirects, organization, featured: {}, banners: [], ...(i.event === true ? { event: true as const } : {}) } }
  const featured: SeoOverrides['featured'] = {}
  for (const [slot, list] of Object.entries((i.featured ?? {}) as Record<string, unknown>)) {
    if (!SLOT_IDS.has(slot)) return { ok: false, error: `Unknown link list: ${slot.slice(0, 60)}` }
    if (!Array.isArray(list)) return { ok: false, error: `Link list ${slot} is not a list.` }
    const def = DFS_SLOTS.find(d => d.id === slot)!
    if (list.length > def.max) return { ok: false, error: `${def.label}: at most ${def.max} links.` }
    const items: FeaturedItem[] = []; const seen = new Set<string>()
    for (const it of list as { path?: unknown; url?: unknown; label?: unknown }[]) {
      const label = clean(it?.label, 40)
      if (label.length < 2 || /[<>]/.test(label)) return { ok: false, error: `${def.label}: every link needs a name of 2–40 characters (no < or >).` }
      const path = typeof it.path === 'string' ? it.path.trim() : '', url = typeof it.url === 'string' ? it.url.trim() : ''
      if (!!path === !!url) return { ok: false, error: `${def.label}: "${label}" needs either a page of the site or an https:// address, not both.` }
      if (path && (!PATH_RE.test(path) || path.includes('..') || !path.endsWith('/') && !/\.[a-z0-9]+$/i.test(path))) return { ok: false, error: `${def.label}: "${label}" has a bad page address.` }
      if (url && !isHttps(url)) return { ok: false, error: `${def.label}: "${label}" must be an https:// address.` }
      const k = path || url
      if (seen.has(k)) return { ok: false, error: `${def.label}: ${k} is listed twice.` }
      seen.add(k); items.push(path ? { path, label } : { url, label })
    }
    if (items.length) featured[slot] = items
  }
  const banners: Banner[] = []; const bids = new Set<string>()
  const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v ? v : '')
  const rawBanners = Array.isArray(i.banners) ? i.banners : []
  if (rawBanners.length > 10) return { ok: false, error: 'Too many banners and pop-ups (max 10).' }
  for (const b of rawBanners as Partial<Banner>[]) {
    const id = clean(b.id, 40), name = clean(b.name, 60), type = b.type
    if (!/^[a-z0-9-]{3,40}$/.test(id) || bids.has(id)) return { ok: false, error: 'Banner has a missing or repeated internal id.' }
    if (name.length < 2) return { ok: false, error: 'Give every banner a name (2–60 characters) so the team can tell them apart.' }
    if (type !== 'bar' && type !== 'popup') return { ok: false, error: `${name}: choose bar or pop-up.` }
    const text = clean(b.text, 300), title = clean(b.title, 120), button = clean(b.button, 60), link = clean(b.link, 300)
    if (!text) return { ok: false, error: `${name}: the message is empty.` }
    if (text.length > (type === 'bar' ? 140 : 220)) return { ok: false, error: `${name}: the message is too long (max ${type === 'bar' ? 140 : 220} characters).` }
    if (title.length > 80) return { ok: false, error: `${name}: the headline is too long (max 80 characters).` }
    if (/[<>]/.test(text + title + button)) return { ok: false, error: `${name}: "<" and ">" are not allowed in banner text.` }
    if (!!button !== !!link) return { ok: false, error: `${name}: a button needs both a label and a link.` }
    if (button && (button.length < 2 || button.length > 30)) return { ok: false, error: `${name}: the button label must be 2–30 characters.` }
    if (link && !((PATH_RE.test(link) && link.endsWith('/') && !link.includes('..')) || isHttps(link))) return { ok: false, error: `${name}: the link must be a page of the site (like /speakers/) or an https:// address.` }
    const starts = day(b.starts), ends = day(b.ends)
    if ((b.starts && !starts) || (b.ends && !ends)) return { ok: false, error: `${name}: dates must be real calendar dates.` }
    if (starts && ends && ends < starts) return { ok: false, error: `${name}: the end date is before the start date.` }
    let pages: Banner['pages'] = 'all'
    if (b.pages === 'home') pages = 'home'
    else if (Array.isArray(b.pages)) {
      const list = b.pages.map(x => clean(x, 200)).filter(Boolean)
      if (list.length > 20 || list.some(x => !PATH_RE.test(x) || !x.endsWith('/') || x.includes('..'))) return { ok: false, error: `${name}: page list must be addresses like /about/ (max 20).` }
      pages = list.length ? list : 'all'
    }
    const dismiss = Number(b.dismiss_days ?? 7)
    if (!Number.isInteger(dismiss) || dismiss < 1 || dismiss > 90) return { ok: false, error: `${name}: "hide for" must be 1–90 days.` }
    const delay = b.delay_s === undefined || b.delay_s === null ? undefined : Number(b.delay_s)
    if (delay !== undefined && (!Number.isInteger(delay) || delay < 0 || delay > 30)) return { ok: false, error: `${name}: the pop-up delay must be 0–30 seconds.` }
    bids.add(id)
    banners.push({ id, name, type, enabled: b.enabled !== false, ...(title && type === 'popup' ? { title } : {}), text, ...(button ? { button, link } : {}), ...(starts ? { starts } : {}), ...(ends ? { ends } : {}), pages, dismiss_days: dismiss, ...(type === 'popup' && delay !== undefined ? { delay_s: delay } : {}) })
  }
  return { ok: true, value: { pages, redirects, organization, featured, banners } }
}

/** Pages with the policies, terms and cookie information. Their wording stays with Madhu, so where such an address leads is not for approvers either: a redirect would show visitors another text.
    Looked at part by part (/general-terms-conditions/). Rather one address too many than one too few: the only consequence is that an administrator sets the redirect. */
export const isPolicyPath = (p: string) => p.toLowerCase().split('/').some(part => {
  const s = part.replace(/\.[a-z]+$/, ''), w = s.split(/[-_.]+/).filter(Boolean), has = (...xs: string[]) => xs.some(x => w.includes(x)), only = (...xs: string[]) => xs.includes(w.join('-'))
  return /privacy|cookie|gdpr|disclaimer|imprint|impressum|datenschutz|privasi|data-?protection|(policy|policies)$|terms-?and-?cond|terms-?of-?(use|service|sale)/.test(s)
    || (has('terms') && (w.length <= 4 || has('conditions'))) || has('tnc', 'tncs') || only('conditions', 't-c', 't-and-c', 't-and-cs', 'legal', 'consent', 'refund', 'refunds', 'cancellation', 'cancellations')
    || (has('legal') && has('notice', 'notices', 'info', 'information', 'statement', 'conditions', 'page')) || (has('consent') && has('form', 'notice', 'settings', 'preferences'))
})
/** Policy addresses whose redirect this change adds, changes or removes. */
export function policyRedirects(before: SeoOverrides, after: SeoOverrides): string[] {
  const at = (s: SeoOverrides, from: string) => JSON.stringify(s.redirects.filter(r => r.from === from).map(r => [r.to, r.code]))
  return [...new Set([...before.redirects, ...after.redirects].map(r => r.from))].filter(p => isPolicyPath(p) && at(before, p) !== at(after, p)).sort()
}

/* Marketing may publish text-only changes directly; redirects, structured data, event details and the menu/footer link lists (which can break links, navigation or search listings) need an approver. An approver puts them live without asking anybody else. */
export function needsApproval(before: SeoOverrides, after: SeoOverrides): boolean {
  return !sameJson(before.redirects, after.redirects) || !sameJson(before.organization ?? null, after.organization ?? null) || !sameJson(before.featured ?? {}, after.featured ?? {}) || !!before.event !== !!after.event
}
