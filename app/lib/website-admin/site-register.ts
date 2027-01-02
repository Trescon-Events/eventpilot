import { supabaseAdmin } from '@/app/lib/supabase'
import type { Series } from './profiles-list'
import { scopeOf } from './scope'
import { checkDetails, foldersFromLink, type SiteDetails } from './site-details'
import { DETAILS_KIND } from './site-details-store'
import { opens } from './site-open'
import { allSites } from './sites'

/* The checks before a website is registered, shared by the guided setup and the requests editors send (new-website/route.ts). */
export const folderOf = (url: string | null) => scopeOf(url)?.base ?? ''

/** From a pasted link to the website it belongs to. */
export async function findWebsite(series: Series, link: unknown): Promise<{ error: string } | { folder: string; title: string }> {
  const c = foldersFromLink(series, link)
  if ('error' in c) return c
  let error = ''
  for (const folder of c.folders) { const r = await opens(series, folder); if ('title' in r) return { folder, title: r.title }; error = r.problem }
  return { error }
}

/** What stops these details from being used, or null. */
export async function conflict(series: Series, eventId: string, d: SiteDetails, homeId: string): Promise<string | null> {
  const [{ data: ev }, sites] = await Promise.all([supabaseAdmin.from('events').select('id, staff_portal_series_id').eq('id', eventId).maybeSingle(), allSites()])
  if (ev?.staff_portal_series_id !== series.staffPortalSeriesId) return `That event is not part of ${series.name} in the Staff Portal.`
  if (eventId === homeId) return 'That event already holds the series page.'
  const at = (url: string | null) => { const s = scopeOf(url); return s ? s.host + s.base : '' }
  if (sites.some(s => s.anchorId !== eventId && at(s.siteUrl) === at(d.live_url))) return `${series.key}${folderOf(d.live_url)} is already set up for another event.`
  if (sites.some(s => s.anchorId !== eventId && s.currentEventId === eventId)) return 'That event already has a website.'
  if (sites.some(s => s.anchorId === eventId && scopeOf(s.siteUrl)?.host !== series.key && s.siteUrl)) return 'That event already has a website on another address.'
  const r = await opens(series, folderOf(d.live_url))
  return 'problem' in r ? r.problem : null
}

export type Waiting = { id: string; event_id: string; created_by: string | null; created_at: string; details: SiteDetails }
/** New websites and corrections that editors sent and no approver has looked at yet. */
export async function waitingDetails(series: Series): Promise<Waiting[]> {
  const { data, error } = await supabaseAdmin.from('website_versions').select('id, event_id, snapshot, created_by, created_at').eq('kind', DETAILS_KIND).eq('status', 'pending').order('created_at')
  if (error) throw new Error('The waiting requests could not be read.')
  return ((data ?? []) as (Omit<Waiting, 'details'> & { snapshot: unknown })[]).flatMap(({ snapshot, ...p }) => { const c = checkDetails(snapshot); return c.ok && c.value.series === series.key ? [{ ...p, details: c.value }] : [] })
}
