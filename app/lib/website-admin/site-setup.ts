import { inScope, scopeOf } from './scope'
import { archivesOf, type Archive } from './site-archive'
import type { SeoOverrides } from './seo-overrides'

/* The switch for the shared cookie banner, tracking and visit counts of websites that share a domain. The banner itself lives in the domain's router Worker (repo worldaishow-router, site-setup.js);
   the Worker asks EventPilot which websites are switched on and which Tag Manager container to load after a visitor accepts. Pure part; the database part is site-setup-store.ts. */

/** Domains whose router can add the banner, with the shared Tag Manager container and the name of the router in Cloudflare. */
export const SHARED_DOMAINS: Record<string, { gtm: string; router: string }> = {
  'worldaishow.com': { gtm: 'GTM-TXVM3FKK', router: 'worldaishow-router' },
}
export type BannerSwitch = { on: boolean }
export const asSwitch = (x: unknown): BannerSwitch | null => (x && typeof x === 'object' && typeof (x as BannerSwitch).on === 'boolean' ? { on: (x as BannerSwitch).on } : null)

/** What Google is told about an event: taken from the event, never typed in the SEO settings. */
export type EventFacts = { name: string; place: string; start: string; end: string }
export type SeoAnswer = { pages: SeoOverrides['pages']; redirects: SeoOverrides['redirects']; orgs: (NonNullable<SeoOverrides['organization']> & { at: string })[]; events: (EventFacts & { at: string })[] }
export type SetupAnswer = { v: 1; gtm: string | null; sites: string[]; archives: Omit<Archive, 'event_id' | 'made_at'>[]; seo: SeoAnswer }
type SiteInput = { liveUrl: string | null; on: boolean; archives?: unknown; seo?: SeoOverrides | null; event?: EventFacts | null }

/** The published SEO settings of all websites of one domain in one list. Each website can only speak for its own pages, whatever was stored. */
function seoAnswer(sites: { base: string; mine: (p: string) => boolean; seo?: SeoOverrides | null; event?: EventFacts | null }[]): SeoAnswer {
  const has = sites.filter(s => s.seo)
  return {
    pages: Object.fromEntries(has.flatMap(s => Object.entries(s.seo!.pages).filter(([p]) => s.mine(p)))),
    redirects: has.flatMap(s => s.seo!.redirects.filter(r => s.mine(r.from))),
    orgs: has.flatMap(s => (s.seo!.organization ? [{ at: s.base, ...s.seo!.organization }] : [])),
    events: has.flatMap(s => (s.seo!.event && s.event ? [{ at: s.base, ...s.event }] : [])),
  }
}
/** What the router is told: the folders of this domain that are switched on, the published SEO settings, and the archives of finished editions (an archive has the banner when its website has it). Public: nothing here is secret. */
export function setupAnswer(host: string, sites: SiteInput[]): SetupAnswer | null {
  const domain = Object.prototype.hasOwnProperty.call(SHARED_DOMAINS, host) ? SHARED_DOMAINS[host] : null
  if (!domain) return null
  const urls = sites.map(s => s.liveUrl)
  const here = sites.filter(s => scopeOf(s.liveUrl)?.host === host).map(s => { const scope = scopeOf(s.liveUrl, urls)!; return { base: scope.base, mine: (p: string) => inScope(scope, p), on: s.on, archives: archivesOf(s.archives), seo: s.seo, event: s.event } })
  const on = here.filter(s => s.on).flatMap(s => [s.base, ...s.archives.map(a => a.at)])
  return { v: 1, gtm: domain.gtm, sites: [...new Set(on)].sort(), archives: here.flatMap(s => s.archives).map(({ at, from, origin, label }) => ({ at, from, origin, label })), seo: seoAnswer(here) }
}
/** Can this website use the shared banner? */
export const hasSharedBanner = (liveUrl: string | null | undefined) => { const s = scopeOf(liveUrl); return !!s && Object.prototype.hasOwnProperty.call(SHARED_DOMAINS, s.host) }
