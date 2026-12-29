import { DFS_SLOTS, type SlotDef } from './featured-slots'
import { siteByAnchor } from './sites'

/* What differs from one website to the next. Keyed on the registered live address: a site that is not listed here gets NO repository writes and no
   HubSpot figures, so one website's settings can never be published into another's. */
export type SiteProfile = {
  brand: string                       // exactly as written in HubSpot form_event_brand / events_consented
  short: string
  repo: { owner: string; repo: string }
  visitorProperty: string | null      // HubSpot "pages in the last 30 days" property, filled by that site's visitor workflow
  featuredSlots: SlotDef[]            // must match SLOTS in the site repo's overrides script
}

const DIFC = 'DIFC-Innovation-Hub-Events'
const PROFILES: Record<string, SiteProfile> = {
  'dubaifintechsummit.com': { brand: 'Dubai FinTech Summit', short: 'DFS', repo: { owner: DIFC, repo: 'dubaifintechsummit-web' }, visitorProperty: 'dfs_website_pages_last_30_days', featuredSlots: DFS_SLOTS },
  'dubaifamilywealthsummit.com': { brand: 'Dubai Family Wealth Summit', short: 'DFWS', repo: { owner: DIFC, repo: 'dubaifamilywealthsummit-web' }, visitorProperty: 'dfws_website_pages_last_30_days', featuredSlots: [] },
}

export function profileForUrl(url: string | null | undefined): SiteProfile | null {
  try { return PROFILES[new URL(url ?? '').hostname.replace(/^www\./, '')] ?? null } catch { return null }
}
export async function siteProfile(anchorId: string): Promise<SiteProfile | null> {
  return profileForUrl((await siteByAnchor(anchorId))?.siteUrl)
}
