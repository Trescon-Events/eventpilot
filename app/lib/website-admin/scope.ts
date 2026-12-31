/* Which part of a domain a registered website is. Several event websites can share one domain, each in its own folder (worldaishow.com/philippines/, worldaishow.com/malaysia/); a website's live
   address says which. Everything that reads a site or its figures goes through here, so one edition's pages, visits and searches are never counted as another's.
   For a website that has its whole domain to itself the filters below are exactly the hostname filter used before folders existed. Pure; the list of neighbours comes from sites.ts (siteScope). */

export type SiteScope = {
  origin: string
  host: string          // without www.
  base: string          // '/' or '/philippines/', always with both slashes
  without: string[]     // folders inside base that belong to other registered websites
}

const ended = (p: string) => (p.endsWith('/') ? p : p + '/')
const bare = (h: string) => h.replace(/^www\./, '')
const place = (url: string | null | undefined) => {
  try { const u = new URL(url ?? ''); return /^https?:$/.test(u.protocol) ? { origin: u.origin, host: bare(u.hostname), base: ended(u.pathname) } : null } catch { return null }
}

export function scopeOf(liveUrl: string | null | undefined, allLiveUrls: (string | null | undefined)[] = []): SiteScope | null {
  const me = place(liveUrl); if (!me) return null
  const inside = allLiveUrls.map(place).filter(o => o && o.host === me.host && o.base !== me.base && o.base.startsWith(me.base)).map(o => o!.base)
  return { ...me, without: [...new Set(inside)].sort() }
}
export const homeUrl = (s: SiteScope) => s.origin + s.base
/** 'worldaishow.com/philippines', or just the domain: the key of PROFILES and the name shown to people. */
export const siteKey = (s: Pick<SiteScope, 'host' | 'base'>) => s.host + s.base.slice(0, -1)

export function inScope(s: Pick<SiteScope, 'base' | 'without'>, pathname: string): boolean {
  const p = ended(pathname)
  return p.startsWith(s.base) && !s.without.some(w => p.startsWith(w))
}
/** The page of a series shares its domain with all its editions, registered here or not. Its own pages are the home page and these folders. Keep in step with ROOT_ALSO in the router (repo worldaishow-router). */
const SERIES_FOLDERS: Record<string, string[]> = { 'worldaishow.com': ['/blogs/'] }
/** Like inScope, but the page of a series never takes an edition that nobody has registered yet for its own. For reading and judging pages; figures from Google use the filters below. */
export function ownPage(s: SiteScope, pathname: string): boolean {
  const mine = s.base === '/' && Object.prototype.hasOwnProperty.call(SERIES_FOLDERS, s.host) ? SERIES_FOLDERS[s.host] : null
  return inScope(s, pathname) && (!mine || pathname === '/' || mine.some(f => ended(pathname).startsWith(f)))
}
/** A path as seen from the website's own home page: '/philippines/speakers/' -> '/speakers/'. Paths outside the folder are left as they are. */
export const relPath = (base: string, pathname: string) => (ended(pathname).startsWith(base) ? '/' + pathname.slice(base.length) : pathname)

/* ---- Google Analytics 4 ---- */
const ga = (fieldName: string, matchType: string, value: string) => ({ filter: { fieldName, stringFilter: { matchType, value } } })
const folder = (b: string) => ({ orGroup: { expressions: [ga('pagePath', 'BEGINS_WITH', b), ga('pagePath', 'EXACT', b.slice(0, -1))] } })
export function ga4SiteFilter(s: SiteScope): object {
  const parts: object[] = [ga('hostName', 'EXACT', s.host)]
  if (s.base !== '/') parts.push(folder(s.base))
  for (const w of s.without) parts.push({ notExpression: folder(w) })
  return parts.length === 1 ? parts[0] : { andGroup: { expressions: parts } }
}

/* ---- Search Console: extra fields for a searchAnalytics query (nothing for a site that has its domain to itself) ---- */
const rx = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export function gscSiteFilter(s: SiteScope): object {
  const under = (bases: string[]) => `^https?://(www\\.)?${rx(s.host)}(${bases.map(b => rx(b.slice(0, -1))).join('|')})([/?#]|$)`
  const filters = [
    ...(s.base !== '/' ? [{ dimension: 'page', operator: 'includingRegex', expression: under([s.base]) }] : []),
    ...(s.without.length ? [{ dimension: 'page', operator: 'excludingRegex', expression: under(s.without) }] : []),
  ]
  return filters.length ? { dimensionFilterGroups: [{ groupType: 'and', filters }] } : {}
}
