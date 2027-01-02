import { supabaseAdmin } from '@/app/lib/supabase'
import { eventEnded, strictEventDays } from '@/app/lib/events/event-days'
import { ARCHIVE_KIND } from './site-archive'
import { inScope } from './scope'
import { EMPTY_OVERRIDES, type SeoOverrides } from './seo-overrides'
import { DETAILS_KIND } from './site-details-store'
import { asSwitch, hasSharedBanner, setupAnswer, type EventFacts, type SetupAnswer } from './site-setup'
import { siteScope } from './sites'

export const BANNER_KIND = 'site_banner'
export const SEO_KIND = 'seo'

/** The approved switch of one website; off when nothing was ever approved. */
export async function liveBanner(eventId: string): Promise<{ on: boolean }> {
  const { data } = await supabaseAdmin.from('website_versions').select('snapshot').eq('event_id', eventId).eq('kind', BANNER_KIND).eq('status', 'published').order('published_at', { ascending: false }).limit(1).maybeSingle()
  return asSwitch(data?.snapshot) ?? { on: false }
}

/** For a website on a shared domain: which addresses are its own. Null for a website with its own code (its settings go to its repository). 'unknown' = the list of websites could not be read. */
export async function sharedPages(liveUrl: string | null | undefined): Promise<((path: string) => boolean) | null | 'unknown'> {
  if (!hasSharedBanner(liveUrl)) return null
  const scope = await siteScope(liveUrl)
  return scope ? p => inScope(scope, p) : 'unknown'
}

type EventRow = { id: string; name: string | null; actual_start_date: string | null; actual_end_date: string | null; public_venue_display: string | null; timezone: string | null }
/** The event as Google may be told about it. Null while the exact days or the place are not known, and once it is over: a guess would be shown to people as a fact. */
export function eventFacts(e: EventRow | undefined, where: { country: string | null; place?: string | null }, now = new Date()): EventFacts | null {
  if (!e?.name) return null
  const { start, end } = strictEventDays(e), { country } = where, venue = e.public_venue_display?.trim() || where.place?.trim() || ''      // the event's own venue always wins over the place from the website setup
  if (!start || !end || eventEnded(end, now, e.timezone)) return null
  const place = venue && country && !venue.toLowerCase().includes(country.toLowerCase()) ? `${venue}, ${country}` : venue || country
  return place ? { name: e.name.trim(), place, start, end } : null
}
const EVENT_COLUMNS = 'id, name, actual_start_date, actual_end_date, public_venue_display, timezone'
/** From the approved details of a website: its country, and the place the team gave for Google. */
export const whereOf = (snapshot: unknown) => { const d = snapshot as { country?: unknown; google_place?: unknown } | null, text = (x: unknown) => (typeof x === 'string' ? x : null); return { country: text(d?.country), place: text(d?.google_place) } }
export async function eventFactsFor(anchorId: string): Promise<EventFacts | null> {
  const { data: site } = await supabaseAdmin.from('event_sites').select('*').eq('event_id', anchorId).maybeSingle()
  const id = (site as { current_event_id?: string | null } | null)?.current_event_id ?? anchorId
  const [{ data: e }, { data: d }] = await Promise.all([
    supabaseAdmin.from('events').select(EVENT_COLUMNS).eq('id', id).maybeSingle(),
    supabaseAdmin.from('website_versions').select('snapshot').eq('event_id', anchorId).eq('kind', DETAILS_KIND).eq('status', 'published').order('published_at', { ascending: false }).limit(1).maybeSingle(),
  ])
  return eventFacts((e ?? undefined) as EventRow | undefined, whereOf(d?.snapshot))
}

/** Null = not a domain we manage. Throws when the database cannot be read: the router then keeps its last good answer instead of switching everything off. */
export async function domainSetup(host: string): Promise<SetupAnswer | null> {
  if (!setupAnswer(host, [])) return null
  const [sites, versions] = await Promise.all([
    supabaseAdmin.from('event_sites').select('*'),
    supabaseAdmin.from('website_versions').select('event_id, kind, snapshot').in('kind', [BANNER_KIND, ARCHIVE_KIND, SEO_KIND, DETAILS_KIND]).eq('status', 'published').order('published_at', { ascending: true }),
  ])
  if (sites.error || versions.error) throw new Error('The website list could not be read.')
  const latest = (kind: string) => new Map((versions.data ?? []).filter(v => v.kind === kind).map(v => [v.event_id as string, v.snapshot as unknown]))   // the latest one wins
  const banner = latest(BANNER_KIND), archives = latest(ARCHIVE_KIND), seo = latest(SEO_KIND), details = latest(DETAILS_KIND)
  const rows = (sites.data ?? []).map(s => ({ anchor: s.event_id as string, liveUrl: s.live_url as string | null, current: ((s.current_event_id as string | null | undefined) ?? s.event_id) as string, archived: s.commissioning_state === 'archived' }))
  const settings = (id: string) => { const x = seo.get(id); return x && typeof x === 'object' ? { ...EMPTY_OVERRIDES, ...x } as SeoOverrides : null }
  const wanted = rows.filter(r => hasSharedBanner(r.liveUrl) && settings(r.anchor)?.event)
  const events = new Map<string, EventRow>()
  if (wanted.length) {
    const { data, error } = await supabaseAdmin.from('events').select(EVENT_COLUMNS).in('id', wanted.map(r => r.current))
    if (error) throw new Error('The events could not be read.')
    for (const e of (data ?? []) as EventRow[]) events.set(e.id, e)
  }
  return setupAnswer(host, rows.map(r => ({
    liveUrl: r.liveUrl, archives: archives.get(r.anchor), on: !r.archived && (asSwitch(banner.get(r.anchor))?.on ?? false),
    seo: r.archived ? null : settings(r.anchor), event: eventFacts(events.get(r.current), whereOf(details.get(r.anchor))),
  })))
}
