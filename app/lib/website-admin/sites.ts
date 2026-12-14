import { supabaseAdmin } from '@/app/lib/supabase'

/* A website (event_sites row) and its CURRENT edition. event_sites.event_id is the permanent anchor every website table is keyed on; current_event_id (migration website_edition_migration.sql)
   is the event workspace the site serves now. Until that migration is applied, or while it is null, the anchor event is the current edition. */

export type SiteRow = { anchorId: string; siteUrl: string | null; status: string | null; currentEventId: string; columnReady: boolean }

type Raw = { event_id: string; live_url?: string | null; site_url: string | null; status: string | null; current_event_id?: string | null }

export const toSite = (r: Raw): SiteRow => ({ anchorId: r.event_id, siteUrl: r.live_url ?? r.site_url, status: r.status, currentEventId: r.current_event_id ?? r.event_id, columnReady: 'current_event_id' in r })

export async function allSites(): Promise<SiteRow[]> {
  const { data } = await supabaseAdmin.from('event_sites').select('*')
  return ((data ?? []) as Raw[]).map(toSite)
}
export async function siteByAnchor(anchorId: string): Promise<SiteRow | null> {
  const { data } = await supabaseAdmin.from('event_sites').select('*').eq('event_id', anchorId).maybeSingle()
  return data ? toSite(data as Raw) : null
}
/** The site this event belongs to, either as its anchor or as the edition it currently serves. */
export async function siteForEvent(eventId: string): Promise<SiteRow | null> {
  const own = await siteByAnchor(eventId)
  if (own) return own
  const { data, error } = await supabaseAdmin.from('event_sites').select('*').eq('current_event_id', eventId).maybeSingle()
  return !error && data ? toSite(data as Raw) : null
}
