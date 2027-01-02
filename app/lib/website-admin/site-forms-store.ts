import { supabaseAdmin } from '@/app/lib/supabase'
import { HUBSPOT_PORTAL } from '@/app/lib/smart-data/hubspot-fields'
import { getUrl, sitemapUrls } from './crawl'
import { datesIn, parsePage } from './seo-audit-parse'
import { SERIES } from './profiles-list'
import { siteProfile } from './profiles'
import { homeUrl, ownPage } from './scope'
import { liveDetails } from './site-details-store'
import { checkForm, formIdsIn, isMagure, kindOf, readDef, scriptsIn, suggestForms, type Finding, type FormListing, type Kind } from './site-forms'
import { siteByAnchor, siteScope } from './sites'

/* Reads the pages and scripts of a website to find its HubSpot forms, reads each form the way a visitor's browser does (no key), and saves the result in website_content_state under the reserved path '__forms__'.
   The names of all forms, for the search and the suggestions, and who is notified come from the HubSpot forms key. GET requests only: nothing in HubSpot or on the website is changed. */

const PATH = '__forms__', MAX_PAGES = 80, MAX_SCRIPTS = 160, BUDGET_MS = 60_000
export type CheckedForm = { id: string; name: string; source: string; kind: Kind; pages: string[]; linked: boolean; ours: boolean; findings: Finding[]; problem?: string }
export type FormsReport = { at: string; pages: number; forms: CheckedForm[]; suggestions: { id: string; name: string; kind: Kind }[]; linked: string[]; namesRead: boolean; cut: boolean; hidden?: { path: string; title: string; forms: string[] }[] }   // hidden = pages that open, but that no page and no sitemap leads to

let cache: { at: number; list: FormListing[] } | null = null
/** All forms of the account (about 850), names only. Kept for ten minutes: the account and its limits are shared. */
export async function allForms(): Promise<FormListing[]> {
  if (cache && Date.now() - cache.at < 600_000) return cache.list
  const key = process.env.HUBSPOT_API_KEY
  if (!key) throw new Error('no key')
  const list: FormListing[] = []; let after: string | undefined
  do {
    const r = await fetch(`https://api.hubapi.com/marketing/v3/forms?limit=100${after ? `&after=${encodeURIComponent(after)}` : ''}`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20_000) })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    const d = await r.json() as { results?: { id: string; name: string; updatedAt?: string; configuration?: { notifyRecipients?: unknown[] } }[]; paging?: { next?: { after?: string } } }
    for (const f of d.results ?? []) list.push({ id: f.id.toLowerCase(), name: f.name, updatedAt: f.updatedAt ?? null, notified: Array.isArray(f.configuration?.notifyRecipients) ? f.configuration.notifyRecipients.length : null })
    after = d.paging?.next?.after
  } while (after && list.length < 5000)
  cache = { at: Date.now(), list }
  return list
}

async function each<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length); let i = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]) } }))
  return out
}
/** Where event websites keep their forms, below their own folder. */
const USUAL_PAGES = ['general-enquiry/', 'contact/', 'contact-us/', 'enquiry/', 'speaker-enquiry/', 'sponsorship-enquiry/', 'sponsor-enquiry/', 'exhibitor-enquiry/', 'media-enquiry/', 'association-enquiry/', 'partner-enquiry/', 'delegate-enquiry/', 'group-enquiry/', 'speaker-onboarding/', 'speaker-registration/', 'sponsor-registration/', 'sponsor-onboarding/', 'partner-onboarding/', 'media-registration/', 'media-onboarding/', 'register/', 'registration/']
/** The name people know a page by: its address, because unlinked pages often still have the title of the home page. */
const pageName = (html: string, path: string) => { const h = parsePage(html, null).h1[0]?.trim(); return h && h.length >= 4 && h.length <= 60 ? h : (path.split('/').filter(Boolean).pop() ?? path).replace(/-/g, ' ').replace(/^./, c => c.toUpperCase()) }
const slash = (p: string) => (p.endsWith('/') ? p : `${p}/`)

export async function lastForms(anchorId: string): Promise<FormsReport | null> {
  const { data, error } = await supabaseAdmin.from('website_content_state').select('findings').eq('event_id', anchorId).eq('path', PATH).maybeSingle()
  if (error) throw new Error('The last check could not be read.')
  return (data?.findings as FormsReport | undefined) ?? null
}

/** For the overview of a website: never checked, or how many things to fix. null when it could not be read. */
export async function formsState(anchorId: string): Promise<{ checked: boolean; fix: number } | null> {
  try { const r = await lastForms(anchorId); return { checked: !!r, fix: r ? r.forms.reduce((n, f) => n + f.findings.filter(x => x.level === 'fix').length + (f.problem ? 1 : 0), 0) : 0 } } catch { return null }
}

/** `budget` = how long pages may be read. HubSpot gets a little time of its own after that. */
export async function runForms(eventId: string, budget = BUDGET_MS): Promise<FormsReport | { error: string }> {
  const site = await siteByAnchor(eventId), profile = await siteProfile(eventId), scope = await siteScope(site?.siteUrl), series = SERIES.find(s => s.name === profile?.series)
  if (!site || !profile || !scope || !series) return { error: 'The forms check works for websites of a series, such as World AI Show.' }
  const stop = Date.now() + budget, home = homeUrl(scope); let cut = false
  const text = async (url: string) => { if (Date.now() > stop) { cut = true; return null } try { const r = await getUrl(url); return r.ok && new URL(r.url).hostname.replace(/^www\./, '') === scope.host ? { url: r.url, body: await r.text() } : null } catch { return null } }
  const [first, details, before, listed] = await Promise.all([text(home).then(r => r ?? text(home)), liveDetails(), lastForms(site.anchorId), allForms().catch(e => { console.error('[site-forms] names:', e instanceof Error ? e.message : e); return null })])
  if (!first) return { error: 'The website’s home page did not open, so nothing was checked. Try again in a few minutes.' }

  // Pages: the home page, the sitemap, and whatever those pages link to (three steps).
  const pages = new Map<string, string>([[scope.base, first.body]]); let next = [first.body], extra = (await sitemapUrls(scope, stop)).map(u => new URL(u).pathname)
  for (let step = 0; step < 3 && pages.size < MAX_PAGES; step++) {
    const found = next.flatMap(h => parsePage(h, null).links).map(h => { try { const u = new URL(h, home); return u.hostname.replace(/^www\./, '') === scope.host ? u.pathname : '' } catch { return '' } })
    const todo = [...new Set([...extra, ...found].filter(p => p && !/\.[a-z0-9]{2,5}$/i.test(p)).map(slash))].filter(p => ownPage(scope, p) && !pages.has(p)).slice(0, MAX_PAGES - pages.size)
    extra = []; if (!todo.length) break
    const got = await each(todo, 8, p => text(scope.origin + p)); next = []
    got.forEach((g, i) => { if (g && ownPage(scope, new URL(g.url).pathname)) { pages.set(todo[i], g.body); next.push(g.body) } })
  }
  // The usual addresses of forms, tried as well: a page nobody links to is invisible to visitors, and to everything above. Only where a made-up address says "not found".
  const hidden: string[] = [], tried = USUAL_PAGES.map(p => scope.base + p).filter(p => !pages.has(p))
  if (pages.size < MAX_PAGES && !(await text(`${home}eventpilot-check-${Date.now().toString(36)}/`))) (await each(tried, 8, p => text(scope.origin + p))).forEach((g, i) => { const at = g && slash(new URL(g.url).pathname); if (g && at === tried[i] && !pages.has(at)) { pages.set(at, g.body); hidden.push(at) } })
  // Scripts: many websites keep their forms in a script. Two steps, because a script can load others.
  const usedBy = new Map<string, Set<string>>(), scripts = new Map<string, string>()
  for (const [p, body] of pages) for (const s of scriptsIn(body, scope.origin + p, scope.base)) usedBy.set(s, (usedBy.get(s) ?? new Set()).add(p))
  for (let step = 0; step < 2; step++) {
    const from = step ? [...scripts].flatMap(([p, b]) => scriptsIn(b, scope.origin + p, scope.base)) : [...usedBy.keys()], todo = [...new Set(from)].filter(s => s.startsWith(scope.base) && !scripts.has(s)).slice(0, MAX_SCRIPTS - scripts.size)
    ;(await each(todo, 8, s => text(scope.origin + s))).forEach((g, i) => { if (g) scripts.set(todo[i], g.body) })
  }
  const where = new Map<string, Set<string>>(), put = (id: string, p?: string) => { const s = where.get(id) ?? new Set<string>(); if (p) s.add(p); where.set(id, s) }
  for (const [p, body] of pages) formIdsIn(body).forEach(id => put(id, p))
  // A form found only in a script that nearly every page loads says nothing about where it is shown.
  for (const [s, body] of scripts) for (const id of formIdsIn(body)) { const on = usedBy.get(s) ?? new Set<string>(); put(id); if (on.size && on.size <= Math.max(3, pages.size / 4) && !where.get(id)!.size) on.forEach(p => put(id, p)) }

  const linked = (before?.linked ?? []).filter(id => !where.has(id)), names = new Map((listed ?? []).map(f => [f.id, f])), ids = [...where.keys(), ...linked]
  const own = details.get(site.anchorId), otherPlaces = [...details].filter(([id, d]) => id !== site.anchorId && d.series === series.key && d.place !== own?.place).map(([, d]) => d.place)
  const expect = { site: profile.name, brand: profile.brand, country: profile.country, interestArea: series.interestArea, host: scope.host, base: scope.base, homeDates: [...new Set(datesIn(first.body.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&ndash;/g, '–').replace(/\s+/g, ' ')).map(d => d.iso))], otherPlaces }
  const forms = await each(ids, 4, async (id): Promise<CheckedForm> => {
    const listing = names.get(id) ?? null, on = [...(where.get(id) ?? [])].sort(), base = { id, pages: on, linked: linked.includes(id) }
    try {
      const r = await fetch(`https://forms.hsforms.com/embed/v3/form/${HUBSPOT_PORTAL}/${id}/json`, { signal: AbortSignal.timeout(Math.max(1000, Math.min(12_000, stop + 20_000 - Date.now()))) }), def = r.ok ? readDef(await r.json().catch(() => null)) : null
      const source = def?.fields.find(f => f.name === 'consent_source_form')?.value ?? '', name = listing?.name || source || `Form ${id.slice(0, 8)}`
      if (!def) return { ...base, name, source, kind: kindOf(name), ours: true, findings: [], problem: r.status === 404 || r.status === 400 ? 'This form does not exist in HubSpot any more, so visitors see nothing in its place.' : 'HubSpot did not show this form. Try the check again.' }
      const ours = !isMagure(name)
      return { ...base, name, source, kind: kindOf(name), ours, findings: ours ? checkForm(def, expect, listing, on.map(p => p.slice(scope.base.length - 1))) : [] }
    } catch { return { ...base, source: '', name: listing?.name ?? `Form ${id.slice(0, 8)}`, kind: kindOf(listing?.name ?? ''), ours: true, findings: [], problem: 'HubSpot did not answer for this form. Try the check again.' } }
  })
  const { data: ev } = await supabaseAdmin.from('events').select('name').eq('id', site.currentEventId).maybeSingle(), year = String(ev?.name ?? '').match(/\b20\d\d\b/)?.[0] ?? ''
  const report: FormsReport = { at: new Date().toISOString(), pages: pages.size, forms: forms.sort((a, b) => a.name.localeCompare(b.name)), linked, namesRead: !!listed, cut, hidden: hidden.map(path => ({ path, title: pageName(pages.get(path)!, path), forms: [...where].filter(([, on]) => on.has(path)).map(([id]) => id) })),
    suggestions: own && listed ? suggestForms(listed, series.short, own.place, year, [...where.keys()]).map(f => ({ id: f.id, name: f.name, kind: kindOf(f.name) })) : [] }
  await saveForms(site.anchorId, report)
  return report
}
export async function saveForms(anchorId: string, r: FormsReport): Promise<void> {
  const { error } = await supabaseAdmin.from('website_content_state').upsert({ event_id: anchorId, path: PATH, content_hash: r.at, findings: r, checked_at: new Date().toISOString() }, { onConflict: 'event_id,path' })
  if (error) throw new Error('The result could not be saved.')
}

/** The recorded names of an edition's own forms, for telling two editions in one country apart. A form that belongs to another country is not its own. */
export async function sourceForms(anchorIds: string[]): Promise<Map<string, string[]>> {
  if (!anchorIds.length) return new Map()
  const { data, error } = await supabaseAdmin.from('website_content_state').select('event_id, findings').eq('path', PATH).in('event_id', anchorIds)
  if (error) return new Map()
  return new Map((data ?? []).map(d => [d.event_id as string, ((d.findings as FormsReport | null)?.forms ?? []).filter(f => f.ours && !f.problem && f.source && !f.findings.some(x => x.key === 'country' || x.key === 'source')).map(f => f.source)]))
}
