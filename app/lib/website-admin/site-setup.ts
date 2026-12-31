import { scopeOf } from './scope'
import { archivesOf, type Archive } from './site-archive'

/* The switch for the shared cookie banner, tracking and visit counts of websites that share a domain. The banner itself lives in the domain's router Worker (repo worldaishow-router, site-setup.js);
   the Worker asks EventPilot which websites are switched on and which Tag Manager container to load after a visitor accepts. Pure part; the database part is site-setup-store.ts. */

/** Domains whose router can add the banner, with the shared Tag Manager container. */
export const SHARED_DOMAINS: Record<string, { gtm: string }> = {
  'worldaishow.com': { gtm: 'GTM-TXVM3FKK' },
}
export type BannerSwitch = { on: boolean }
export const asSwitch = (x: unknown): BannerSwitch | null => (x && typeof x === 'object' && typeof (x as BannerSwitch).on === 'boolean' ? { on: (x as BannerSwitch).on } : null)

export type SetupAnswer = { v: 1; gtm: string | null; sites: string[]; archives: Omit<Archive, 'event_id' | 'made_at'>[] }
/** What the router is told: the folders of this domain that are switched on, and the archives of finished editions (an archive has the banner when its website has it). Public: nothing here is secret. */
export function setupAnswer(host: string, sites: { liveUrl: string | null; on: boolean; archives?: unknown }[]): SetupAnswer | null {
  const domain = Object.prototype.hasOwnProperty.call(SHARED_DOMAINS, host) ? SHARED_DOMAINS[host] : null
  if (!domain) return null
  const here = sites.filter(s => scopeOf(s.liveUrl)?.host === host).map(s => ({ base: scopeOf(s.liveUrl)!.base, on: s.on, archives: archivesOf(s.archives) }))
  const on = here.filter(s => s.on).flatMap(s => [s.base, ...s.archives.map(a => a.at)])
  return { v: 1, gtm: domain.gtm, sites: [...new Set(on)].sort(), archives: here.flatMap(s => s.archives).map(({ at, from, origin, label }) => ({ at, from, origin, label })) }
}
/** Can this website use the shared banner? */
export const hasSharedBanner = (liveUrl: string | null | undefined) => { const s = scopeOf(liveUrl); return !!s && Object.prototype.hasOwnProperty.call(SHARED_DOMAINS, s.host) }
