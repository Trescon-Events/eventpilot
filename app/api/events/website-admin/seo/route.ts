import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { websiteRole } from '@/app/lib/website-admin/access'
import { daysAgo, gscConnection, gscQuery, iso, shapeRows } from '@/app/lib/website-admin/gsc'
import { parsePage } from '@/app/lib/website-admin/seo-audit-parse'
import { getUrl, sitemapUrls, MAX_PAGES } from '@/app/lib/website-admin/crawl'
import { gscSiteFilter } from '@/app/lib/website-admin/scope'
import { siteScope } from '@/app/lib/website-admin/sites'

/* SEO dashboard (read-only).
   GET ?event_id=X&mode=performance  -> Search Console: totals (last 28 days vs the 28 before), top queries, top pages.
   GET ?event_id=X&mode=pages        -> every page of the live site's sitemap with its title and description (for the editor).
   The event-site audit has its own route: ../seo-audit.
   Nothing is changed on the site. Anyone with Website Admin access for the event may read it. */

async function siteFor(eventId: string) {
  const { data: site } = await supabaseAdmin.from('event_sites').select('id, live_url').eq('event_id', eventId).maybeSingle()
  return site as { id: string; live_url: string | null } | null
}

async function performance(siteId: string, liveUrl: string | null) {
  const c = await gscConnection(siteId)
  if (!('token' in c)) return { connected: false as const, ...(c.error ? { error: c.error } : {}) }
  const { token, property: prop } = c
  const scope = await siteScope(liveUrl)
  if (!scope) return { connected: true as const, error: 'No live web address registered.' }
  const mine = gscSiteFilter(scope)
  // Search Console data lags about two days.
  const end = iso(daysAgo(2)), start = iso(daysAgo(29)), pEnd = iso(daysAgo(30)), pStart = iso(daysAgo(57))
  try {
    const [cur, prev, queries, pages] = await Promise.all([
      gscQuery(token, prop, { ...mine, startDate: start, endDate: end }),
      gscQuery(token, prop, { ...mine, startDate: pStart, endDate: pEnd }),
      gscQuery(token, prop, { ...mine, startDate: start, endDate: end, dimensions: ['query'], rowLimit: 20 }),
      gscQuery(token, prop, { ...mine, startDate: start, endDate: end, dimensions: ['page'], rowLimit: 20 }),
    ])
    const tot = (r: typeof cur) => ({ clicks: r[0]?.clicks ?? 0, impressions: r[0]?.impressions ?? 0, ctr: r[0]?.ctr ?? 0, position: r[0]?.position ?? 0 })
    return { connected: true as const, range: { start, end }, current: tot(cur), previous: tot(prev), queries: shapeRows(queries), pages: shapeRows(pages) }
  } catch (e) {
    return { connected: true as const, error: e instanceof Error ? e.message : 'Search Console error' }
  }
}

function inspect(html: string) {
  const f = parsePage(html, null)
  return { title: f.title, description: f.description }
}

type Crawled = { url: string; status: number; title: string; description: string }
const crawlCache = new Map<string, { at: number; pages: Crawled[]; capped: boolean }>()
async function crawl(liveUrl: string): Promise<{ pages: Crawled[]; capped: boolean } | { error: string }> {
  const hit = crawlCache.get(liveUrl)
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit
  const scope = await siteScope(liveUrl)
  if (!scope) return { error: 'No live web address registered.' }
  const urls = await sitemapUrls(scope)
  if (urls.length === 0) return { error: 'No sitemap.xml found or it lists no pages.' }
  const pages: Crawled[] = []
  let i = 0
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (i < urls.length) {
      const url = urls[i++]
      try { const r = await getUrl(url); const html = r.ok ? await r.text() : ''; pages.push({ url, status: r.status, ...inspect(html) }) }
      catch { pages.push({ url, status: 0, title: '', description: '' }) }
    }
  }))
  const res = { at: Date.now(), pages, capped: urls.length >= MAX_PAGES }
  crawlCache.set(liveUrl, res)
  return res
}

export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  if (!/^[0-9a-f-]{36}$/i.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const role = await websiteRole(getSession(req), eventId)
  if (!role) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const site = await siteFor(eventId)
  if (!site) return NextResponse.json({ error: 'No website registered for this event.' }, { status: 400 })
  const mode = req.nextUrl.searchParams.get('mode')
  if (mode === 'pages') {
    if (!site.live_url) return NextResponse.json({ error: 'No live URL registered.' }, { status: 400 })
    const c = await crawl(site.live_url)
    if ('error' in c) return NextResponse.json(c)
    return NextResponse.json({ pages: c.pages.filter(p => p.status === 200).map(p => ({ path: new URL(p.url).pathname, title: p.title, description: p.description })).sort((a, b) => a.path.localeCompare(b.path)) })
  }
  return NextResponse.json(await performance(site.id, site.live_url))
}
