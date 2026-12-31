import { supabaseAdmin } from '@/app/lib/supabase'
import type { Series } from './profiles-list'
import { scopeOf, siteKey } from './scope'
import { checkDetails, type SiteDetails } from './site-details'
import { allSites, type SiteRow } from './sites'

export const DETAILS_KIND = 'site_details'

/** The approved details per website (all websites when no ids are given). */
export async function liveDetails(ids?: string[]): Promise<Map<string, SiteDetails>> {
  let q = supabaseAdmin.from('website_versions').select('event_id, snapshot').eq('kind', DETAILS_KIND).eq('status', 'published').order('published_at', { ascending: true })
  if (ids) q = q.in('event_id', ids)
  const { data, error } = await q
  if (error) throw new Error('The website details could not be read.')
  const out = new Map<string, SiteDetails>()
  for (const v of data ?? []) { const c = checkDetails(v.snapshot); if (c.ok) out.set(v.event_id as string, c.value) }   // the latest one wins
  return out
}

/** The registered page of the series itself. Its approvers, alert recipients and Google connections are the starting point of every edition. */
export async function seriesHome(series: Series): Promise<SiteRow | null> {
  return (await allSites()).find(s => { const at = scopeOf(s.siteUrl); return at !== null && siteKey(at) === series.key }) ?? null
}

/** Puts an approved edition into EventPilot: the website, the Google connections of its series, and the same approvers and alert recipients. Safe to run again after a failure part-way:
    nothing is duplicated, and choices already made for this website are kept. Throws with a message for the user. */
export async function registerEdition(eventId: string, d: SiteDetails, homeAnchorId: string, addedBy: string | null): Promise<void> {
  const fail = (what: string) => { throw new Error(`${what} Nothing is lost: approve it again.`) }
  const now = new Date().toISOString(), site = { live_url: d.live_url, registrable_domain: d.series, updated_at: now }
  const { data: old, error: readError } = await supabaseAdmin.from('event_sites').select('id').eq('event_id', eventId).maybeSingle()
  if (readError) fail('The website list could not be read.')
  const saved = old
    ? await supabaseAdmin.from('event_sites').update(site).eq('id', old.id).select('id').single()
    : await supabaseAdmin.from('event_sites').insert({ event_id: eventId, ...site, launch_scenario: 'existing_domain_new_edition', commissioning_state: 'in_progress' }).select('id').single()
  if (saved.error || !saved.data) return fail('The website could not be saved.')
  const { data: home, error: homeError } = await supabaseAdmin.from('event_sites').select('id').eq('event_id', homeAnchorId).single()
  if (homeError || !home) return fail('The series page could not be read.')

  const [conns, approvers, recipients] = await Promise.all([
    supabaseAdmin.from('site_connections').select('provider, account_ref, property_ref, stream_ref').eq('site_id', home.id).in('provider', ['ga4', 'search_console']),
    supabaseAdmin.from('website_admin_approvers').select('staff_id').eq('event_id', homeAnchorId),
    supabaseAdmin.from('website_admin_recipients').select('staff_id').eq('event_id', homeAnchorId),
  ])
  if (conns.error || approvers.error || recipients.error) fail('The settings of the series could not be read.')
  const people = (rows: { staff_id: unknown }[] | null) => (rows ?? []).map(r => ({ event_id: eventId, staff_id: r.staff_id as string, added_by: addedBy }))
  const siteId = saved.data.id as string
  // People are copied only while the website has none of its own, so a later correction never brings back someone who was removed.
  const copyPeople = async (table: 'website_admin_approvers' | 'website_admin_recipients', rows: ReturnType<typeof people>) => {
    if (!rows.length) return null
    const { count, error } = await supabaseAdmin.from(table).select('staff_id', { count: 'exact', head: true }).eq('event_id', eventId)
    return error ?? (count ? null : (await supabaseAdmin.from(table).upsert(rows, { onConflict: 'event_id,staff_id', ignoreDuplicates: true })).error)
  }
  const errors = await Promise.all([
    conns.data?.length ? supabaseAdmin.from('site_connections').upsert(conns.data.map(c => ({ ...c, site_id: siteId, status: 'connected_unverified', last_error: null })), { onConflict: 'site_id,provider', ignoreDuplicates: true }).then(r => r.error) : null,
    copyPeople('website_admin_approvers', people(approvers.data)), copyPeople('website_admin_recipients', people(recipients.data)),
  ])
  if (errors.some(Boolean)) fail('The Google connections or the people of the series could not be copied.')
}
