import { siteByAnchor } from './sites'
import { profileForUrl, type SiteProfile } from './profiles-list'
import { editionProfile } from './site-details'
import { liveDetails } from './site-details-store'

export { profileForUrl, type SiteProfile }
/** A website's settings: the fixed ones for the sites listed in code, otherwise what the team set up and an approver approved. */
export async function siteProfile(anchorId: string): Promise<SiteProfile | null> {
  const site = await siteByAnchor(anchorId)
  if (!site) return null
  return profileForUrl(site.siteUrl) ?? editionProfile((await liveDetails([anchorId])).get(anchorId), site.siteUrl)
}
