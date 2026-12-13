/* The SEO settings Website Admin manages for a site. Stored as a version snapshot (kind 'seo') and published as website-admin-overrides.json in the DFS repo, where
   apply_website_admin_overrides.py applies it to the static site (titles, descriptions, manual redirects, Organization schema). Validation is strict on purpose:
   the file is written to a production repo, so anything unexpected is rejected rather than cleaned up silently. */

import { SLOT_IDS, DFS_SLOTS, type FeaturedItem } from './featured-slots'

export type SeoOverrides = {
  pages: Record<string, { title?: string; description?: string }>
  redirects: { from: string; to: string; code: 301 | 302 }[]
  organization: null | { name: string; url: string; logo?: string; sameAs?: string[] }
  /** Featured links per slot (menus/footer), see featured-slots.ts. A slot that is absent keeps the site's own list. */
  featured: Record<string, FeaturedItem[]>
}
export const EMPTY_OVERRIDES: SeoOverrides = { pages: {}, redirects: [], organization: null, featured: {} }
export const OVERRIDES_FILE = 'website-admin-overrides.json'

const PATH_RE = /^\/[A-Za-z0-9\-_./]*$/
const isHttps = (u: unknown) => { try { return typeof u === 'string' && new URL(u).protocol === 'https:' && u.length < 300 } catch { return false } }
const clean = (s: unknown, max: number) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, max) : '')

export function validateOverrides(input: unknown): { ok: true; value: SeoOverrides } | { ok: false; error: string } {
  if (!input || typeof input !== 'object') return { ok: false, error: 'Settings missing.' }
  const i = input as Record<string, unknown>
  const pages: SeoOverrides['pages'] = {}
  for (const [path, v] of Object.entries((i.pages ?? {}) as Record<string, { title?: unknown; description?: unknown }>)) {
    if (!PATH_RE.test(path) || path.includes('..') || !path.endsWith('/')) return { ok: false, error: `Bad page path: ${path.slice(0, 80)}` }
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
  return { ok: true, value: { pages, redirects, organization, featured } }
}

/* Marketing may publish text-only changes directly; redirects, structured data and the menu/footer link lists (which can break links, navigation or search listings) need an approver. */
export function needsApproval(before: SeoOverrides, after: SeoOverrides): boolean {
  return JSON.stringify(before.redirects) !== JSON.stringify(after.redirects) || JSON.stringify(before.organization) !== JSON.stringify(after.organization) || JSON.stringify(before.featured ?? {}) !== JSON.stringify(after.featured ?? {})
}
