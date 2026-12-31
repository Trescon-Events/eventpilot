import { DFS_SLOTS, type SlotDef } from './featured-slots'
import { scopeOf, siteKey } from './scope'

/* What differs from one website to the next. Keyed on the registered live address, domain plus folder ('worldaishow.com/philippines'): a site that is neither listed here nor set up by the team (site-details.ts) gets NO repository writes and no
   HubSpot figures, so one website's settings can never be published into another's. */
export type SiteProfile = {
  brand: string                       // exactly as written in HubSpot form_event_brand / events_consented
  country?: string                    // exactly as written in HubSpot form_event_country. Set for an edition of a series: all editions share one brand, so only brand AND country tell them apart
  sourceForms?: string[]              // names of this edition's own forms (HubSpot consent_source_form); set only to tell two editions in one country apart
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
const PROFILES: Record<string, SiteProfile> = {
  'dubaifintechsummit.com': { brand: 'Dubai FinTech Summit', name: 'Dubai FinTech Summit', short: 'DFS', repo: { owner: DIFC, repo: 'dubaifintechsummit-web' }, visitorProperty: 'dfs_website_pages_last_30_days', featuredSlots: DFS_SLOTS },
  'dubaifamilywealthsummit.com': { brand: 'Dubai Family Wealth Summit', name: 'Dubai Family Wealth Summit', short: 'DFWS', repo: { owner: DIFC, repo: 'dubaifamilywealthsummit-web' }, visitorProperty: 'dfws_website_pages_last_30_days', featuredSlots: [] },
  // The page and blog of a series. Its editions are NOT listed here: the team adds them on the "Set up a website" screen (site-details.ts), without a code change.
  'worldaishow.com': { brand: WAIS, name: 'World AI Show', short: 'World AI Show', series: WAIS, seriesHome: true, repo: null, visitorProperty: null, featuredSlots: [] },
}

/** Series whose editions the team can add themselves. Key = the domain all editions share; staffPortalSeriesId = the series of its events in the Staff Portal; cloudflareAccount = where its websites are published (an account number, not a secret); interestArea = form_interest_area on its HubSpot forms. */
export type Series = { key: string; name: string; short: string; staffPortalSeriesId: string; cloudflareAccount: string; interestArea: string }
export const SERIES: Series[] = [{ key: 'worldaishow.com', name: WAIS, short: 'WAIS', staffPortalSeriesId: 'a5fd908f-8750-4a5f-9760-48fe290a17ad', cloudflareAccount: 'b27fbe19c7798f8b75ecaeb7b5660f19', interestArea: 'AI' }]
export const seriesByKey = (key: unknown): Series | null => SERIES.find(s => s.key === key) ?? null

export function profileForUrl(url: string | null | undefined): SiteProfile | null {
  const s = scopeOf(url)
  return (s && PROFILES[siteKey(s)]) ?? null
}
