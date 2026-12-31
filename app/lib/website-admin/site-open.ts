import { decodeEntities, getUrl } from './crawl'
import type { Series } from './profiles-list'
import { scopeOf } from './scope'
import { editionUrl } from './site-details'

/** An address that does not exist yet is sent to the page of the series, so "it opens" is not enough: it has to stay in its own folder. */
export async function opens(series: Series, folder: string): Promise<{ problem: string } | { title: string }> {
  try {
    const r = await getUrl(editionUrl(series, folder)), at = scopeOf(r.url)
    if (!r.ok) return { problem: `${series.key}${folder} does not open (error ${r.status}). The website has to be published before it is set up here.` }
    if (at?.host !== series.key || !at.base.startsWith(folder)) return { problem: `${series.key}${folder} is not published yet: visitors are sent to another page. Publish the website first, then set it up here.` }
    return { title: decodeEntities((await r.text()).match(/<title[^>]*>([^<]*)/i)?.[1] ?? '').trim().slice(0, 150) }
  } catch { return { problem: `${series.key}${folder} could not be opened. Try again in a minute.` } }
}
