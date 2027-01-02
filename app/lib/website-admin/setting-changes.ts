import { DFS_SLOTS, type FeaturedItem } from './featured-slots'
import { sameJson as same } from './same-json'
import type { SeoOverrides } from './seo-overrides'
import type { Register } from './tracking'

/* What a change does, in sentences: shown before something goes live, and for a change that waits for approval. Pure, used by the screens and the server. */
const CATEGORY = { necessary: 'always on', analytics: 'analytics, after Accept', marketing: 'marketing, after Accept' } as const
/** The links each list shows on the website now, for a list EventPilot does not hold yet (seo-check.ts reads them). */
export type Shown = Record<string, FeaturedItem[]>
const address = (i: FeaturedItem) => i.path ?? i.url ?? '', link = (i: FeaturedItem) => `“${i.label}” (${address(i)})`
function listChanges(name: string, was: FeaturedItem[] | undefined, next: FeaturedItem[]): string[] {
  if (!was) return [`${name}: the new list is ${next.map(link).join(', ')}. What the website shows there today could not be read.`]
  const old = new Map(was.map(i => [address(i), i])), now = new Set(next.map(address)), stay = (xs: FeaturedItem[], other: { has(k: string): boolean }) => xs.map(address).filter(a => other.has(a))
  const out = [...next.filter(i => !old.has(address(i))).map(i => `${name}: adds ${link(i)}`), ...was.filter(i => !now.has(address(i))).map(i => `${name}: removes ${link(i)}`),
    ...next.flatMap(i => { const o = old.get(address(i)); return o && o.label !== i.label ? [`${name}: “${o.label}” is now called ${link(i)}`] : [] })]
  return same(stay(was, now), stay(next, old)) ? out : [...out, `${name}: new order: ${next.map(i => i.label).join(', ')}`]
}
/** One line for each thing that is different, with what it was before. */
const fields = (name: string, xs: [what: string, was: unknown, now: unknown][]) => xs.filter(([, a, b]) => !same(a ?? '', b ?? '')).map(([what, a, b]) => `${name}: ${what} ${b === undefined || b === '' ? `removed, before “${a}”` : `“${b}”${a === undefined || a === '' ? '' : `, before “${a}”`}`}`)
type Org = NonNullable<SeoOverrides['organization']>
function orgChanges(a: Org | null, b: Org | null): string[] {
  if (!b) return a ? [`Google is no longer told the brand behind this website (before: ${a.name}, ${a.url}${a.logo ? `, logo ${a.logo}` : ''}${a.sameAs?.length ? `, social links ${a.sameAs.join(', ')}` : ''})`] : []
  const name = 'Brand for Google', was = new Set(a?.sameAs ?? []), now = new Set(b.sameAs ?? [])
  return [...fields(name, [['name', a?.name, b.name], ['website', a?.url, b.url], ['logo', a?.logo, b.logo]]), ...[...now].filter(x => !was.has(x)).map(x => `${name}: adds the social link ${x}`), ...[...was].filter(x => !now.has(x)).map(x => `${name}: removes the social link ${x}`)]
}
const pagesOf = (p: SeoOverrides['banners'][number]['pages'] | undefined) => (p === undefined ? undefined : p === 'all' ? 'all pages' : p === 'home' ? 'home page only' : p.join(', '))

export function trackingChanges(before: Register, after: Register): string[] {
  const key = (t: Register['tags'][number]) => `${t.type}|${t.id}`, old = new Map(before.tags.map(t => [key(t), t])), now = new Map(after.tags.map(t => [key(t), t])), name = (t: Register['tags'][number]) => `${t.label || t.type} (${t.id})`
  return [
    ...after.tags.filter(t => !old.has(key(t))).map(t => `Approve ${name(t)}: ${CATEGORY[t.consent]}`),
    ...before.tags.filter(t => !now.has(key(t))).map(t => `No longer approve ${name(t)}`),
    ...after.tags.flatMap(t => { const o = old.get(key(t)); return !o ? [] : [...(o.consent !== t.consent ? [`${name(t)}: ${CATEGORY[t.consent]}, before ${CATEGORY[o.consent]}`] : []), ...(o.label !== t.label ? [`${o.label} is now called ${t.label}`] : []), ...(!same(o.note, t.note) ? [`New note for ${name(t)}`] : [])] }),
  ]
}

export function seoChanges(before: SeoOverrides, after: SeoOverrides, shown: Shown = {}): string[] {
  const out: string[] = []
  for (const path of [...new Set([...Object.keys(before.pages), ...Object.keys(after.pages)])].sort()) for (const k of ['title', 'description'] as const) {
    const a = before.pages[path]?.[k] ?? '', b = after.pages[path]?.[k] ?? '', what = k === 'title' ? 'Title' : 'Description'
    if (a !== b) out.push(b ? `${what} of ${path}: “${b}”` : `${what} of ${path}: back to the website’s own`)
  }
  const old = new Map(before.redirects.map(r => [r.from, r])), now = new Map(after.redirects.map(r => [r.from, r]))
  for (const r of after.redirects) { const o = old.get(r.from); if (!o) out.push(`Visitors of ${r.from} are sent to ${r.to}`); else if (o.to !== r.to) out.push(`Visitors of ${r.from} are sent to ${r.to}, before ${o.to}`); else if (o.code !== r.code) out.push(`${r.from}: now ${r.code === 301 ? 'for good (301)' : 'for the time being (302)'}`) }
  for (const r of before.redirects) if (!now.has(r.from)) out.push(`Visitors of ${r.from} are no longer sent to ${r.to}`)
  out.push(...orgChanges(before.organization ?? null, after.organization ?? null))
  if (!!before.event !== !!after.event) out.push(after.event ? 'Google is told the event’s name, days and place' : 'Google is no longer told about the event')
  for (const d of DFS_SLOTS) { const a = before.featured?.[d.id], b = after.featured?.[d.id]; if (!same(a, b)) out.push(...(b?.length ? listChanges(d.label, a?.length ? a : shown[d.id], b) : [`${d.label}: back to the website’s own list. The list from EventPilot is dropped: ${(a ?? []).map(link).join(', ')}`])) }
  const bars = new Map((before.banners ?? []).map(b => [b.id, b])), left = new Set((after.banners ?? []).map(b => b.id)), kind = (b: SeoOverrides['banners'][number]) => (b.type === 'bar' ? 'Announcement bar' : 'Pop-up')
  for (const b of after.banners ?? []) {
    const o = bars.get(b.id), name = `${kind(b)} “${b.name}”`; if (o && same(o, b)) continue
    if (!o) out.push(`${name} is new and switched ${b.enabled ? 'on' : 'off'}`); else if (o.enabled !== b.enabled) out.push(`${name} is switched ${b.enabled ? 'on' : 'off'}`)
    out.push(...fields(name, [['name for the team', o?.name ?? b.name, b.name], ['type', o ? kind(o) : kind(b), kind(b)], ['headline', o?.title, b.title], ['message', o?.text, b.text], ['button', o?.button, b.button], ['button leads to', o?.link, b.link], ['first day', o?.starts, b.starts], ['last day', o?.ends, b.ends], ['shown on', pagesOf(o?.pages), pagesOf(b.pages)], ['days hidden after closing', o?.dismiss_days, b.dismiss_days], ['seconds until it appears', o?.delay_s, b.delay_s]]))
  }
  for (const b of before.banners ?? []) if (!left.has(b.id)) out.push(`${kind(b)} “${b.name}” is deleted. Its message was “${b.text}”`)
  return out
}
export const bannerChanges = (on: boolean): string[] => on
  ? ['Every visitor who has not chosen yet sees the cookie banner.', 'Analytics and advertising tools load only after the visitor accepts.']
  : ['The cookie banner disappears from every page.', 'Visits are no longer counted, so this website has none in the daily email.']
/** A dialog stays readable: the first ones, and how many more there are. */
export const shortList = (xs: string[], most = 30): string[] => (xs.length > most ? [...xs.slice(0, most - 1), `And ${xs.length - most + 1} more changes`] : xs)
