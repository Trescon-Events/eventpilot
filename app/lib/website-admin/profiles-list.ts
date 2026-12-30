import { DFS_SLOTS, type SlotDef } from './featured-slots'
import { scopeOf, siteKey } from './scope'

/* What differs from one website to the next. Keyed on the registered live address, domain plus folder ('worldaishow.com/philippines'): a site that is not listed here gets NO repository writes and no
   HubSpot figures, so one website's settings can never be published into another's. */
export type SiteProfile = {
  brand: string                       // exactly as written in HubSpot form_event_brand / events_consented
  country?: string                    // exactly as written in HubSpot form_event_country. Set for an edition of a series: all editions share one brand, so only brand AND country tell them apart
  name: string                        // shown to people
  short: string
  series?: string                     // websites with the same value belong together and share one daily email, sent by the website marked seriesHome
  seriesHome?: true
  repo: { owner: string; repo: string } | null   // null = EventPilot cannot write to this website's code
  visitorProperty: string | null      // HubSpot "pages in the last 30 days" property, filled by that site's visitor workflow
  featuredSlots: SlotDef[]            // must match SLOTS in the site repo's overrides script
}

const DIFC = 'DIFC-Innovation-Hub-Events'
const WAIS = 'World AI Show'
const wais = (country: string, short: string): SiteProfile => ({ brand: WAIS, country, name: short.replace('WAIS', WAIS), short, series: WAIS, repo: null, visitorProperty: null, featuredSlots: [] })
const PROFILES: Record<string, SiteProfile> = {
  'dubaifintechsummit.com': { brand: 'Dubai FinTech Summit', name: 'Dubai FinTech Summit', short: 'DFS', repo: { owner: DIFC, repo: 'dubaifintechsummit-web' }, visitorProperty: 'dfs_website_pages_last_30_days', featuredSlots: DFS_SLOTS },
  'dubaifamilywealthsummit.com': { brand: 'Dubai Family Wealth Summit', name: 'Dubai Family Wealth Summit', short: 'DFWS', repo: { owner: DIFC, repo: 'dubaifamilywealthsummit-web' }, visitorProperty: 'dfws_website_pages_last_30_days', featuredSlots: [] },
  // World AI Show, in order of event date; the series page last. A website still has to be registered before any of this is used.
  'worldaishow.com/philippines': wais('Philippines', 'WAIS Philippines'),
  'worldaishow.com/mumbai/enterprise': wais('India', 'WAIS Mumbai'),
  'worldaishow.com/indonesia': wais('Indonesia', 'WAIS Indonesia'),
  'worldaishow.com/malaysia': wais('Malaysia', 'WAIS Malaysia'),
  'worldaishow.com': { brand: WAIS, name: 'World AI Show', short: 'World AI Show', series: WAIS, seriesHome: true, repo: null, visitorProperty: null, featuredSlots: [] },
}

/** Position in the list above: the order of the editions in the series email. */
export const profileOrder = (p: SiteProfile) => Object.values(PROFILES).indexOf(p)

export function profileForUrl(url: string | null | undefined): SiteProfile | null {
  const s = scopeOf(url)
  return (s && PROFILES[siteKey(s)]) ?? null
}
