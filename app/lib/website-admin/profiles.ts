import { siteByAnchor } from './sites'
import { profileForUrl, profileOrder, type SiteProfile } from './profiles-list'

export { profileForUrl, profileOrder, type SiteProfile }
export async function siteProfile(anchorId: string): Promise<SiteProfile | null> {
  return profileForUrl((await siteByAnchor(anchorId))?.siteUrl)
}
