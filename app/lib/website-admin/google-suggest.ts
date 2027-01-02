import type { AuditInput } from './seo-audit-checks'
import type { OldAddress, TitleFix } from './setup-flow'
import { relPath } from './scope'

/* Ready-made suggestions for how Google sees a website, from what the SEO check read. Pure. A person uses each one, changes it, or leaves it for later; nothing here is published by itself. */
const GONE = (s: number) => s === 404 || s === 410
const slash = (p: string) => (p.endsWith('/') || /\.[a-z0-9]{2,5}$/i.test(p) ? p : `${p}/`)
const stem = (w: string) => w.toLowerCase().replace(/(ies)$/, 'y').replace(/s$/, '')
const parts = (p: string) => p.split(/[/\-_]+/).filter(w => w.length > 2).map(stem)

const inGoogle = (i: AuditInput) => { const all = i.pages.filter(p => p.status === 200 && !p.movedTo && p.facts && !p.facts.noindex); return all.some(p => p.inSitemap) ? all.filter(p => p.inSitemap) : all }

/** Pages that share their title get one of their own: the main heading, or the words of the address. The home page keeps the title. */
export function titleFixes(i: AuditInput, site: string): TitleFix[] {
  const pages = inGoogle(i), by = new Map<string, typeof pages>()
  for (const p of pages) { const t = p.facts!.title.trim(); if (t) by.set(t.toLowerCase(), [...(by.get(t.toLowerCase()) ?? []), p]) }
  const used = new Set([...by.keys()]), out: TitleFix[] = [], heads = new Map<string, number>()
  for (const p of pages) { const h = (p.facts!.h1[0] ?? '').toLowerCase(); heads.set(h, (heads.get(h) ?? 0) + 1) }
  for (const group of by.values()) {
    if (group.length < 2) continue
    const keep = group.find(p => p.path === i.base)
    for (const p of group) {
      if (p === keep) continue
      const h = (p.facts!.h1[0] ?? '').trim(), address = relPath(i.base, p.path).split('/').filter(Boolean).pop() ?? '', words = address.replace(/[-_]+/g, ' ').replace(/^./, c => c.toUpperCase())
      const name = h.length >= 5 && h.length <= 45 && heads.get(h.toLowerCase()) === 1 && !h.toLowerCase().includes(site.toLowerCase()) ? h : words
      const title = [`${name} | ${site}`, `${words} | ${site}`, `${words} (${relPath(i.base, p.path)}) | ${site}`].find(t => !used.has(t.toLowerCase())) ?? ''
      if (!name || !title) continue
      used.add(title.toLowerCase()); out.push({ path: p.path, now: p.facts!.title, title })
    }
  }
  return out.slice(0, 30)
}

/** The page an old address most likely became, by the words in the address. '' = no good guess: a person chooses. */
export function likelyPage(from: string, paths: string[], base: string): string {
  const mine = [...new Set(parts(relPath(base, from)))]; if (!mine.length) return ''
  const best = paths.map(path => { const theirs = new Set(parts(relPath(base, path))), hit = mine.filter(w => theirs.has(w)).length; return { path, score: hit / Math.max(mine.length, theirs.size), all: hit === mine.length } }).sort((a, b) => b.score - a.score || Number(b.all) - Number(a.all) || a.path.length - b.path.length)[0]
  return best && best.score >= 0.5 ? best.path : ''
}

/** Addresses that no longer open although Google shows them or a page links to them, without the ones that already lead somewhere. */
export function oldAddresses(i: AuditInput, redirected: string[], mine: (path: string) => boolean): { list: OldAddress[]; paths: string[] } {
  const paths = [...new Set(inGoogle(i).map(p => p.path))].sort(), have = new Set(redirected.map(slash)), why = new Map<string, string>()
  const linked = new Set(i.pages.flatMap(p => (p.facts?.links ?? []).flatMap(h => { try { const u = new URL(h, i.origin + p.path); return u.origin === i.origin ? [slash(u.pathname)] : [] } catch { return [] } })))
  for (const p of [...i.linkProbes, ...i.pages.map(p => ({ path: p.path, status: p.status, external: false }))]) if (GONE(p.status) && !p.external && linked.has(slash(p.path))) why.set(slash(p.path), 'A page of the website links to it.')
  for (const g of i.google ?? []) if (GONE(g.probe.status)) why.set(slash(g.path), `Google showed it ${g.impressions} ${g.impressions === 1 ? 'time' : 'times'} in the last 90 days.`)
  return { paths, list: [...why].filter(([from]) => !have.has(from) && mine(from) && !/\.[a-z0-9]{2,5}$/i.test(from)).slice(0, 20).map(([from, w]) => ({ from, why: w, to: likelyPage(from, paths, i.base) })) }
}
/** People type and paste an address with and without the last "/"; both have to lead on. */
export const bothWays = (from: string) => [...new Set([from, from.endsWith('/') ? from.slice(0, -1) : `${from}/`])].filter(p => p.length > 1)
