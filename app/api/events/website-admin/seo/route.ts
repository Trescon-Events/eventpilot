import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { websiteRole } from '@/app/lib/website-admin/access'
import { getGoogleServiceAccountToken } from '@/app/lib/security/google-service-account-auth'

/* SEO dashboard (read-only).
   GET ?event_id=X&mode=performance  -> Search Console: totals (last 28 days vs the 28 before), top queries, top pages.
   GET ?event_id=X&mode=audit        -> crawls the live site's own sitemap (same hostname only, capped) and reports page-level SEO problems:
                                        missing/duplicate/long/short titles, missing/duplicate descriptions, missing H1, several H1s, no canonical, noindex, no social image.
   Nothing is changed on the site. Anyone with Website Admin access for the event may read it. */

const MAX_PAGES = 300
const iso = (d: Date) => d.toISOString().slice(0, 10)
const daysAgo = (n: number) => { const d = new Date(); d.setUTCDate(d.getUTCDate() - n); return d }

async function siteFor(eventId: string) {
  const { data: site } = await supabaseAdmin.from('event_sites').select('id, live_url').eq('event_id', eventId).maybeSingle()
  return site as { id: string; live_url: string | null } | null
}

async function gsc(token: string, property: string, body: object) {
  const res = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(property)}/searchAnalytics/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const j = await res.json().catch(() => ({})) as { rows?: { keys?: string[]; clicks: number; impressions: number; ctr: number; position: number }[]; error?: { message?: string } }
  if (!res.ok) throw new Error(j.error?.message ?? `Search Console error (HTTP ${res.status})`)
  return j.rows ?? []
}

async function performance(siteId: string) {
  const { data: conn } = await supabaseAdmin.from('site_connections').select('property_ref').eq('site_id', siteId).eq('provider', 'search_console').maybeSingle()
  if (!conn?.property_ref) return { connected: false as const }
  const token = await getGoogleServiceAccountToken()
  if (!token) return { connected: false as const, error: 'Google service account not configured.' }
  const prop = conn.property_ref as string
  // Search Console data lags about two days.
  const end = iso(daysAgo(2)), start = iso(daysAgo(29)), pEnd = iso(daysAgo(30)), pStart = iso(daysAgo(57))
  try {
    const [cur, prev, queries, pages] = await Promise.all([
      gsc(token, prop, { startDate: start, endDate: end }),
      gsc(token, prop, { startDate: pStart, endDate: pEnd }),
      gsc(token, prop, { startDate: start, endDate: end, dimensions: ['query'], rowLimit: 20 }),
      gsc(token, prop, { startDate: start, endDate: end, dimensions: ['page'], rowLimit: 20 }),
    ])
    const tot = (r: typeof cur) => ({ clicks: r[0]?.clicks ?? 0, impressions: r[0]?.impressions ?? 0, ctr: r[0]?.ctr ?? 0, position: r[0]?.position ?? 0 })
    const shape = (r: typeof queries) => r.map(x => ({ key: x.keys?.[0] ?? '', clicks: x.clicks, impressions: x.impressions, ctr: x.ctr, position: x.position }))
    return { connected: true as const, range: { start, end }, current: tot(cur), previous: tot(prev), queries: shape(queries), pages: shape(pages) }
  } catch (e) {
    return { connected: true as const, error: e instanceof Error ? e.message : 'Search Console error' }
  }
}

async function get(url: string, ms = 10000) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms)
  try { return await fetch(url, { signal: ac.signal, redirect: 'follow', headers: { 'User-Agent': 'EventPilot-SEO-Audit' } }) } finally { clearTimeout(t) }
}

async function sitemapUrls(origin: string, host: string): Promise<string[]> {
  const seen = new Set<string>(); const out: string[] = []
  const queue = [`${origin}/sitemap.xml`]
  while (queue.length && out.length < MAX_PAGES && seen.size < 20) {
    const u = queue.shift()!; if (seen.has(u)) continue; seen.add(u)
    try {
      const r = await get(u); if (!r.ok) continue
      const xml = await r.text()
      for (const m of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
        const loc = m[1].replace(/&amp;/g, '&')
        let h = ''; try { h = new URL(loc).hostname.replace(/^www\./, '') } catch { continue }
        if (h !== host) continue
        if (/\.xml(\?|$)/i.test(loc)) queue.push(loc); else if (out.length < MAX_PAGES) out.push(loc)
      }
    } catch { /* skip unreachable sitemap */ }
  }
  return out
}

const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim()
function inspect(html: string) {
  const title = decode(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '')
  const meta = (n: string) => { const m = html.match(new RegExp(`<meta[^>]+(?:name|property)=["']${n}["'][^>]*>`, 'i'))?.[0]; return m ? decode(m.match(/content=["']([^"']*)["']/i)?.[1] ?? '') : '' }
  return {
    title, description: meta('description'),
    h1: (html.match(/<h1[\s>]/gi) ?? []).length,
    canonical: /<link[^>]+rel=["']canonical["']/i.test(html),
    noindex: /noindex/i.test(meta('robots')),
    ogImage: !!meta('og:image'),
  }
}

type Crawled = { url: string; status: number; title: string; description: string; h1: number; canonical: boolean; noindex: boolean; ogImage: boolean }
const crawlCache = new Map<string, { at: number; pages: Crawled[]; capped: boolean }>()
async function crawl(liveUrl: string): Promise<{ pages: Crawled[]; capped: boolean } | { error: string }> {
  const hit = crawlCache.get(liveUrl)
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit
  const u = new URL(liveUrl); const host = u.hostname.replace(/^www\./, '')
  const urls = await sitemapUrls(u.origin, host)
  if (urls.length === 0) return { error: 'No sitemap.xml found or it lists no pages.' }
  const pages: Crawled[] = []
  let i = 0
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (i < urls.length) {
      const url = urls[i++]
      try { const r = await get(url); const html = r.ok ? await r.text() : ''; pages.push({ url, status: r.status, ...inspect(html) }) }
      catch { pages.push({ url, status: 0, title: '', description: '', h1: 0, canonical: false, noindex: false, ogImage: false }) }
    }
  }))
  const res = { at: Date.now(), pages, capped: urls.length >= MAX_PAGES }
  crawlCache.set(liveUrl, res)
  return res
}

async function audit(liveUrl: string) {
  const c = await crawl(liveUrl)
  if ('error' in c) return c
  const pages = c.pages
  const ok = pages.filter(p => p.status === 200)
  const dupes = (f: 'title' | 'description') => { const m = new Map<string, string[]>(); for (const p of ok) if (p[f]) m.set(p[f], [...(m.get(p[f]) ?? []), p.url]); return [...m.values()].filter(v => v.length > 1) }
  const list = (f: (p: (typeof ok)[number]) => boolean) => ok.filter(f).map(p => p.url)
  const issues = [
    { key: 'unreachable', label: 'Pages that did not load (not 200)', urls: pages.filter(p => p.status !== 200).map(p => `${p.url} (${p.status || 'no response'})`) },
    { key: 'no_title', label: 'Missing title', urls: list(p => !p.title) },
    { key: 'title_long', label: 'Title longer than 65 characters (may be cut off in Google)', urls: list(p => p.title.length > 65) },
    { key: 'title_short', label: 'Title shorter than 15 characters', urls: list(p => !!p.title && p.title.length < 15) },
    { key: 'no_description', label: 'Missing meta description', urls: list(p => !p.description) },
    { key: 'description_long', label: 'Description longer than 165 characters', urls: list(p => p.description.length > 165) },
    { key: 'no_h1', label: 'No H1 heading', urls: list(p => p.h1 === 0) },
    { key: 'many_h1', label: 'More than one H1 heading', urls: list(p => p.h1 > 1) },
    { key: 'no_canonical', label: 'No canonical link', urls: list(p => !p.canonical) },
    { key: 'noindex', label: 'Set to noindex (hidden from Google)', urls: list(p => p.noindex) },
    { key: 'no_og', label: 'No social-share image', urls: list(p => !p.ogImage) },
    { key: 'dupe_title', label: 'Pages sharing the same title', urls: dupes('title').map(g => g.join('  |  ')) },
    { key: 'dupe_description', label: 'Pages sharing the same description', urls: dupes('description').map(g => g.join('  |  ')) },
  ]
  return { crawled: pages.length, capped: c.capped, issues }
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
  if (mode === 'audit') {
    if (!site.live_url) return NextResponse.json({ error: 'No live URL registered.' }, { status: 400 })
    return NextResponse.json(await audit(site.live_url))
  }
  return NextResponse.json(await performance(site.id))
}
