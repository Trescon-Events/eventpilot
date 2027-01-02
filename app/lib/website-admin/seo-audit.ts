import { supabaseAdmin } from '@/app/lib/supabase'
import { eventEnded, strictEventDays } from '@/app/lib/events/event-days'
import { isArchivePath, sitemapUrls } from './crawl'
import { loadAccepted } from './content-scan'
import { githubAppConfigured, readRepoFile } from './github-app'
import { daysAgo, gscConnection, gscQuery, iso, shapeRows } from './gsc'
import { profileForUrl } from './profiles'
import { gscSiteFilter, homeUrl, inScope, ownPage, relPath, type SiteScope } from './scope'
import { sharedPages, SEO_KIND } from './site-setup-store'
import { siteByAnchor, siteScope } from './sites'
import { parsePage, parseRedirects } from './seo-audit-parse'
import { SEARCH_BOTS, applyAccepted, compareRuns, internal, opportunities, runChecks, slash, tally, type AuditInput, type AuditPage, type Check, type Edition, type Opportunity, type Probe, type Tally } from './seo-audit-checks'

/* The event-site audit, network part: collects the facts (sitemap pages, linked pages, robots.txt, redirects from the site's repo, Search Console) and keeps the last result and a short history in
   website_content_state under the reserved path '__seo_audit__'. Read-only towards the website. It only ever requests the registered hostname; a redirect to another site is noted, not followed.
   A website that is one folder of a domain (scope.ts) is judged on the pages in that folder; links to the rest of the domain are only tested for being there.
   The proxy in front of the app gives up at 100 seconds, so everything stops at BUDGET_MS; whatever was not reached is reported as "could not be checked". */

const PATH = '__seo_audit__'
const BUDGET_MS = 70_000
const MAX_EXTRA = 150, MAX_ARCHIVE = 15, MAX_GOOGLE = 150

type Stored = { at: string; seconds: number; pages: number; edition: string; checks: Check[]; previous: Check[] | null; opportunities: Opportunity[]; opportunitiesWhy: string; history: ({ at: string } & Tally)[] }
export type AuditReport = Omit<Stored, 'previous'> & { tally: Tally; fresh: string[]; fixed: number }

const running = new Set<string>()

type Hop = { status: number; url: string; external: boolean; body: string; xRobots: string | null; moved: boolean }
const bare = (h: string) => h.replace(/^www\./, '')

function client(host: string, deadline: number) {
  /** Follows redirects by hand, on this website only. Status 0 = no answer, or out of time. */
  return async function visit(start: string, opts: { body?: boolean; agent?: string } = {}): Promise<Hop> {
    let url = start
    const out = (status: number, x: Partial<Hop> = {}): Hop => ({ status, url, external: false, body: '', xRobots: null, moved: url !== start, ...x })
    for (let tries = 0, hops = 0; hops <= 6;) {
      const left = deadline - Date.now(); if (left < 500) return out(0)
      try {
        const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(Math.min(10_000, left)), headers: { 'User-Agent': opts.agent ?? 'EventPilot-Website-Admin' } })
        if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
          await r.body?.cancel().catch(() => {})
          const next = new URL(r.headers.get('location') as string, url)
          if (!/^https?:$/.test(next.protocol) || bare(next.hostname) !== host) return out(200, { external: true, url: next.origin + next.pathname, moved: true })
          url = next.toString(); hops++; continue
        }
        const html = opts.body && r.ok && /html|text|xml/i.test(r.headers.get('content-type') ?? 'text/html')
        const body = html ? (await r.text()).slice(0, 4_000_000) : ''
        if (!html) await r.body?.cancel().catch(() => {})
        return out(r.status, { body, xRobots: r.headers.get('x-robots-tag') })
      } catch { if (++tries > 1) return out(0) }
    }
    return out(508)   // a redirect loop
  }
}

async function each<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const res: R[] = new Array(items.length); let i = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; res[k] = await fn(items[k]) } }))
  return res
}

async function editionOf(eventId: string): Promise<Edition> {
  const { data } = await supabaseAdmin.from('events').select('name, actual_start_date, actual_end_date, public_dates_display, timezone').eq('id', eventId).maybeSingle()
  const e = (data ?? {}) as { name?: string; actual_start_date?: string; actual_end_date?: string; public_dates_display?: string; timezone?: string }
  const d = strictEventDays(e), named = e.name?.match(/(?<!\d)20\d\d(?!\d)/)?.[0]
  return { name: e.name ?? '', year: d.start ? Number(d.start.slice(0, 4)) : named ? Number(named) : null, start: d.start, end: d.end, publicDates: e.public_dates_display ?? null, ended: eventEnded(d.end, new Date(), e.timezone) }
}

/** A website on a shared domain keeps its redirects in EventPilot itself; null for any other website. */
async function sharedRedirects(anchorId: string, home: string): Promise<string[] | null> {
  if (!(await sharedPages(home))) return null
  const { data, error } = await supabaseAdmin.from('website_versions').select('snapshot').eq('event_id', anchorId).eq('kind', SEO_KIND).eq('status', 'published').order('published_at', { ascending: false }).limit(1).maybeSingle()
  if (error) throw new Error('settings not readable')
  return ((data?.snapshot as { redirects?: { from: string }[] } | undefined)?.redirects ?? []).map(r => r.from)
}

async function collect(scope: SiteScope, siteId: string, anchorId: string, edition: Edition, budget: number): Promise<{ error: string } | { input: AuditInput; opportunities: Opportunity[]; opportunitiesWhy: string }> {
  const { origin, host, base } = scope, home = homeUrl(scope), past = (path: string) => isArchivePath(relPath(base, path)), stop = Date.now() + budget, visit = client(host, stop)
  const probe = async (path: string): Promise<Probe> => { const r = await visit(origin + path); return { path, status: r.status, finalPath: r.external ? r.url : new URL(r.url).pathname, external: r.external } }

  const [homeNow, mapNow, robots, missing] = await Promise.all([visit(home), visit(home + 'sitemap.xml'), visit(origin + '/robots.txt', { body: true }), visit(`${home}eventpilot-check-${Date.now().toString(36)}/`)])
  if (homeNow.status !== 200) return { error: `The website's home page did not open (${homeNow.status || 'no answer'}), so nothing was checked. Try again in a few minutes.` }
  if (mapNow.status !== 200 && mapNow.status !== 404 && mapNow.status !== 410) return { error: `The sitemap could not be read (${mapNow.status || 'no answer'}), so nothing was checked. Try again in a few minutes.` }
  const listed = [...new Set((mapNow.status === 200 || base !== '/' ? await sitemapUrls(scope, stop) : []).map(u => new URL(u).pathname))]

  const read = async (path: string, inSitemap: boolean): Promise<AuditPage> => {
    const r = await visit(origin + path, { body: true }); const at = r.external ? r.url : new URL(r.url).pathname
    return { path, status: r.status, movedTo: r.external || at !== path ? at : null, inSitemap, facts: r.status === 200 && !r.external && r.body ? parsePage(r.body, r.xRobots) : null }
  }
  const pages = await each(listed.includes(base) ? listed : [base, ...listed], 12, p => read(p, listed.includes(p)))

  // Pages linked from those pages but not listed: opened once (one step, not a full crawl). Files (PDF, images) are only checked for being there.
  const known = new Set(pages.map(p => slash(p.path))), extra = new Set<string>(), elsewhere = new Set<string>()
  for (const p of pages) for (const h of p.facts?.links ?? []) { const u = internal(h, p.path, origin); if (u && !known.has(slash(u.pathname)) && !u.pathname.startsWith('/cdn-cgi/')) (ownPage(scope, u.pathname) ? extra : elsewhere).add(u.pathname) }
  const bySlash = [...new Map([...extra].map(p => [slash(p), p])).values()]
  const archive = bySlash.filter(past).sort((a, b) => a.length - b.length).slice(0, MAX_ARCHIVE)
  const more = [...bySlash.filter(p => !past(p)).slice(0, MAX_EXTRA), ...archive]
  const linkProbes: Probe[] = await each([...elsewhere].slice(0, MAX_EXTRA), 12, probe)
  const keep = (p: AuditPage) => {
    if (p.facts && (!p.movedTo || slash(p.path) === p.movedTo)) { const path = p.movedTo ?? p.path; if (!known.has(slash(path))) { known.add(slash(path)); pages.push({ ...p, path, movedTo: null }) } }
    else linkProbes.push({ path: p.path, status: p.status, finalPath: p.movedTo, external: !!p.movedTo?.startsWith('http') })
  }
  ;(await each(more, 12, x => read(x, false))).forEach(keep)
  // An archived edition is usually linked by its front page only, so its other pages are one step further away.
  const seen = pages.filter(p => past(p.path)), deeper = new Set<string>()
  for (const p of seen) for (const h of p.facts?.links ?? []) { const u = internal(h, p.path, origin); if (u && inScope(scope, u.pathname) && past(u.pathname) && !known.has(slash(u.pathname))) deeper.add(slash(u.pathname)) }
  ;(await each([...deeper].slice(0, Math.max(0, MAX_ARCHIVE - seen.length)), 12, x => read(x, false))).forEach(keep)

  // The site's redirect list lives in its own repository.
  const profile = profileForUrl(home)
  let redirects: AuditInput['redirects'] = null, redirectsWhy = 'EventPilot is not connected to this website\'s code, so its redirect list could not be read.'
  const check = async (all: string[]) => {
    const from = [...new Set(all)].slice(0, 200)
    const have = new Set(from), other = from.filter(p => !/\.[a-z0-9]{2,5}$/i.test(p)).map(p => (p.endsWith('/') ? p.slice(0, -1) : p + '/')).filter(p => !have.has(p))
    const [sources, toggled] = [await each(from, 12, probe), await each(other, 12, probe)]
    redirects = { sources, toggled }
  }
  try {
    const kept = await sharedRedirects(anchorId, home)
    if (kept) await check(kept)
    else if (profile?.repo && githubAppConfigured()) await check(parseRedirects((await readRepoFile(profile.repo, 'public/_redirects'))?.text ?? '').filter(r => r.code >= 300 && r.code < 400 && !/[*:]/.test(r.from) && r.from !== '/').map(r => r.from))
  } catch (e) { redirectsWhy = `The site's redirect list could not be read (${e instanceof Error ? e.message : 'error'}).` }

  const [bots, variants] = await Promise.all([
    each(SEARCH_BOTS, 6, async agent => ({ agent, status: (await visit(home, { agent: `Mozilla/5.0 (compatible; ${agent}/1.0)` })).status })),
    each([`http://${host}${base}`, `https://www.${host}${base}`, `http://www.${host}${base}`], 3, async url => { const r = await visit(url); return { url, status: r.status, finalUrl: r.url } }),
  ])

  let google: AuditInput['google'] = null, googleWhy = 'Search Console is not connected for this website.', opps: Opportunity[] = []
  try {
    const c = await gscConnection(siteId)
    if ('token' in c) {
      const [shownPages, queries] = await Promise.all([
        gscQuery(c.token, c.property, { ...gscSiteFilter(scope), startDate: iso(daysAgo(91)), endDate: iso(daysAgo(2)), dimensions: ['page'], rowLimit: 1000 }),
        gscQuery(c.token, c.property, { ...gscSiteFilter(scope), startDate: iso(daysAgo(29)), endDate: iso(daysAgo(2)), dimensions: ['query'], rowLimit: 500 }),
      ])
      const old = new Map<string, number>()
      for (const r of shownPages) { try { const u = new URL(r.keys?.[0] ?? ''); if (bare(u.hostname) === host && inScope(scope, u.pathname) && !known.has(u.pathname)) old.set(u.pathname, (old.get(u.pathname) ?? 0) + r.impressions) } catch { /* not an address */ } }
      const top = [...old].sort((a, b) => b[1] - a[1]).slice(0, MAX_GOOGLE)
      google = await each(top, 12, async ([path, impressions]) => ({ path, impressions, probe: await probe(path) }))
      opps = opportunities(shapeRows(queries), edition.year); googleWhy = ''
    } else if (c.error) googleWhy = c.error
  } catch (e) { googleWhy = `Search Console could not be read (${e instanceof Error ? e.message : 'error'}).` }

  return { opportunities: opps, opportunitiesWhy: googleWhy, input: { origin, base, today: iso(new Date()), edition, pages, robots: { status: robots.status, text: robots.body }, missingPage: missing.external ? 200 : missing.status, variants, bots, linkProbes, redirects, redirectsWhy, google, googleWhy } }
}

async function load(anchorId: string): Promise<Stored | null> {
  const { data, error } = await supabaseAdmin.from('website_content_state').select('findings').eq('event_id', anchorId).eq('path', PATH).maybeSingle()
  if (error) throw new Error('The last check could not be loaded.')
  return (data?.findings as Stored | undefined)?.checks ? data!.findings as Stored : null
}
async function present(anchorId: string, s: Stored): Promise<AuditReport> {
  const acc = await loadAccepted(anchorId), checks = applyAccepted(s.checks, acc), before = s.previous && applyAccepted(s.previous, acc)
  return { at: s.at, seconds: s.seconds, pages: s.pages, edition: s.edition, history: s.history, opportunities: s.opportunities, opportunitiesWhy: s.opportunitiesWhy, checks, tally: tally(checks), ...compareRuns(before, checks) }
}

export async function lastAudit(anchorId: string): Promise<AuditReport | null> {
  const s = await load(anchorId)
  return s ? present(anchorId, s) : null
}

/** read = gets everything the check read, for suggestions that need the pages themselves (setup-look.ts). */
export async function runAudit(anchorId: string, read?: (input: AuditInput) => void, budget = BUDGET_MS): Promise<AuditReport | { error: string }> {
  if (running.has(anchorId)) return { error: 'This check is already running. Give it a minute.' }
  running.add(anchorId)
  try {
    const [site, { data: row }, old] = await Promise.all([siteByAnchor(anchorId), supabaseAdmin.from('event_sites').select('id, live_url').eq('event_id', anchorId).maybeSingle(), load(anchorId)])
    const scope = await siteScope(row?.live_url as string | undefined)
    if (!scope) return { error: 'No live address is registered for this website.' }
    const t0 = Date.now(), series = !!profileForUrl(homeUrl(scope))?.seriesHome
    // The page of a series is not about one event, so it is not measured against the event it happens to be registered under.
    const edition: Edition = series ? { name: profileForUrl(homeUrl(scope))!.name, year: null, start: null, end: null, publicDates: null, ended: false, series: true } : await editionOf(site?.currentEventId ?? anchorId)
    const got = await collect(scope, row!.id as string, anchorId, edition, budget)
    if ('error' in got) return got
    read?.(got.input)
    const checks = runChecks(got.input), at = new Date().toISOString()
    const stored: Stored = { at, seconds: Math.round((Date.now() - t0) / 1000), pages: got.input.pages.filter(p => p.facts).length, edition: edition.name, checks, previous: old?.checks ?? null, opportunities: got.opportunities, opportunitiesWhy: got.opportunitiesWhy,
      history: [...(old?.history ?? []), { at, ...tally(applyAccepted(checks, await loadAccepted(anchorId))) }].slice(-20) }
    const { error } = await supabaseAdmin.from('website_content_state').upsert({ event_id: anchorId, path: PATH, content_hash: at, findings: stored, checked_at: at }, { onConflict: 'event_id,path' })
    if (error) return { error: 'The check ran, but its result could not be saved.' }
    return present(anchorId, stored)
  } finally { running.delete(anchorId) }
}
