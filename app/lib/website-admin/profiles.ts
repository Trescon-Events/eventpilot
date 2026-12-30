import { siteByAnchor } from './sites'
import { profileForUrl, type SiteProfile } from './profiles-list'

export { profileForUrl, type SiteProfile }
export async function siteProfile(anchorId: string): Promise<SiteProfile | null> {
  return profileForUrl((await siteByAnchor(anchorId))?.siteUrl)
}
