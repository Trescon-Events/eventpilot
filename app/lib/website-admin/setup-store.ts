import { supabaseAdmin } from '@/app/lib/supabase'
import { isSuperAdminEmail } from '@/app/lib/access/super-admin'
import { getSession } from '@/app/lib/access/session'
import type { NextRequest } from 'next/server'
import { websiteRole, type WebsiteRole } from './access'
import { validateSummary } from './daily-summary'
import { SUMMARY_KIND } from './daily-summary-store'
import { adsConnectionStatus } from '@/app/lib/google-ads/reports'
import { siteProfile } from './profiles'
import { SERIES, type Series } from './profiles-list'
import { clash, suggestPrefix, toRemove, type Now, type Person, type SetupState } from './setup-flow'
import { scopeOf, siteKey } from './scope'
import { EMPTY_OVERRIDES, type SeoOverrides } from './seo-overrides'
import { seriesRole } from './series-access'
import { liveDetails } from './site-details-store'
import { websitesInSetup } from './site-in-setup'
import { asSwitch } from './site-setup'
import { BANNER_KIND, SEO_KIND, eventFacts, whereOf } from './site-setup-store'
import { allSites, siteByAnchor } from './sites'
import { asRegister, TRACKING_KIND } from './tracking-register'
import { liveVersion } from './versions'
import { alertsStart, ALERTS_KIND } from './visit-alerts-store'
import { fairFrom, validateAlerts } from './visit-alerts'

/* The guided setup, storage part. One row per website in website_content_state ('__setup__'); content_hash is a counter, so two people can never overwrite each other: a write only counts when the counter is still
   the one that was read. */
const PATH = '__setup__', HERE = '__setup_here__', ADS_KIND = 'ads_settings'
const table = () => supabaseAdmin.from('website_content_state')

export async function loadSetup(eventId: string): Promise<{ state: SetupState; rev: number } | null> {
  const { data, error } = await table().select('content_hash, findings').eq('event_id', eventId).eq('path', PATH).maybeSingle()
  if (error) throw new Error('The saved setup could not be read. Try again.')
  return data ? { state: data.findings as SetupState, rev: Number(data.content_hash) || 0 } : null
}
/** How the tools of a website are read after its setup: also what is written straight into the home page. Null for every website that never went through the guided setup; those are read as before. */
export async function setupTools(eventId: string): Promise<SetupTools | null> {
  const s = (await loadSetup(eventId))?.state, run = s?.launch ? s : s?.prior; if (!run?.launch) return null      // while the steps are gone through again, the last run counts
  return { since: run.launch.at, planned: toRemove(run).map(t => t.key) }
}
export type SetupTools = { since: string; planned: string[] }
/** Which tools the daily check does not report: those it found last time, and, only the first time after the setup, those somebody already has the task to remove. Once such a tool is gone and comes back, it is reported like any other. */
export const knownTools = (prev: { keys: string[]; at: string } | null, full: SetupTools | null) => new Set([...(prev?.keys ?? []), ...(full && (!prev || Date.parse(prev.at) < Date.parse(full.since)) ? full.planned : [])])
export async function createSetup(eventId: string, by: string): Promise<void> {
  const state: SetupState = { v: 1, step: 2, startedBy: by, startedAt: new Date().toISOString(), looks: {}, choices: {}, stamps: {}, launch: null, done: null, tasks: {} }
  const { error } = await table().insert({ event_id: eventId, path: PATH, content_hash: '1', findings: state, checked_at: state.startedAt })
  if (error && error.code !== '23505') throw new Error('The setup could not be saved. Try again.')      // duplicate key = somebody else just started it
}
/** Changes the saved setup. `fn` gets the newest copy and may run more than once; it returns null to leave everything as it is. */
export async function changeSetup(eventId: string, fn: (s: SetupState) => SetupState | null): Promise<{ state: SetupState; rev: number }> {
  for (let tries = 0; tries < 8; tries++) {
    const at = await loadSetup(eventId); if (!at) throw new Error('This setup no longer exists. Reload the page.')
    const next = fn(structuredClone(at.state)); if (!next) return at
    const { data, error } = await table().update({ content_hash: String(at.rev + 1), findings: next, checked_at: new Date().toISOString() }).eq('event_id', eventId).eq('path', PATH).eq('content_hash', String(at.rev)).select('event_id')
    if (error) throw new Error('The setup could not be saved. Try again.')
    if (data?.length) return { state: next, rev: at.rev + 1 }
    await new Promise(r => setTimeout(r, 40 + Math.random() * 120))
  }
  throw new Error('Somebody else is changing this setup right now. Try again in a moment.')
}
export async function dropSetup(eventId: string): Promise<boolean> { return !(await table().delete().eq('event_id', eventId).in('path', [PATH, HERE])).error }

/** Who has this setup open right now. Only a courtesy: what keeps work safe is the counter above. */
export async function here(eventId: string, me: Person): Promise<string[]> {
  const { data } = await table().select('findings').eq('event_id', eventId).eq('path', HERE).maybeSingle(), now = Date.now(), all = (data?.findings ?? {}) as Record<string, { name: string; at: number }>
  const open = Object.fromEntries(Object.entries(all).filter(([id, x]) => id !== me.id && now - x.at < 120_000))
  await table().upsert({ event_id: eventId, path: HERE, content_hash: '', findings: { ...open, [me.id]: { name: me.name, at: now } }, checked_at: new Date().toISOString() }, { onConflict: 'event_id,path' })
  return Object.values(open).map(x => x.name)
}

/* ---- who may do what ---- */
export type Ctx = { series: Series; homeId: string; role: WebsiteRole; me: Person; sid: string | null; event: EventRow }
export type EventRow = { id: string; name: string; status: string | null; staff_portal_series_id: string | null; actual_start_date: string | null; actual_end_date: string | null; public_venue_display: string | null; timezone: string | null }
export const EVENT_COLUMNS = 'id, name, status, staff_portal_series_id, actual_start_date, actual_end_date, public_venue_display, timezone'
/** The person's role for the setup of this event: their role on the page of the series, or on the website itself once it is registered. */
export async function setupContext(req: NextRequest, eventId: string): Promise<Ctx | { error: string; status: number }> {
  const session = getSession(req)
  if (!session) return { error: 'Sign in first.', status: 401 }
  const { data, error } = await supabaseAdmin.from('events').select(EVENT_COLUMNS).eq('id', eventId).maybeSingle()
  if (error) return { error: 'The event could not be read. Try again.', status: 503 }
  const event = data as EventRow | null, series = SERIES.find(s => s.staffPortalSeriesId === event?.staff_portal_series_id)
  if (!event || !series) return { error: `Only events of ${SERIES.map(s => s.name).join(', ')} are set up here. Other websites are added by an administrator.`, status: 404 }
  const { role: ofSeries, homeId } = await seriesRole(session, series), own = ofSeries === 'admin' || ofSeries === 'approver' ? null : await websiteRole(session, eventId), role = own === 'approver' ? own : ofSeries
  if (!role) return { error: 'Not authorized.', status: 403 }
  if (!homeId) return { error: `The ${series.name} series page is not in EventPilot yet. That is done once, before the first website.`, status: 409 }
  if (eventId === homeId) return { error: 'This event holds the page of the series, which is not set up here.', status: 409 }
  const sid = /^[0-9a-f-]{36}$/i.test(session.sid) ? session.sid : null, { data: me } = sid ? await supabaseAdmin.from('staff_members').select('name').eq('id', sid).maybeSingle() : { data: null }
  return { series, homeId, role, sid, event, me: { id: sid ?? 'admin', name: (me?.name as string | undefined) ?? 'Administrator' } }
}

/* ---- what is live now ---- */
async function people(table_: 'website_admin_approvers' | 'website_admin_recipients', eventId: string): Promise<(Person & { email: string })[]> {
  const { data, error } = await supabaseAdmin.from(table_).select('staff_id').eq('event_id', eventId)
  if (error) throw new Error('The people of this website could not be read.')
  const ids = (data ?? []).map(r => r.staff_id as string), { data: staff } = ids.length ? await supabaseAdmin.from('staff_members').select('id, name, email, access_enabled').in('id', ids) : { data: [] }
  return (staff ?? []).filter(p => p.access_enabled !== false).map(p => ({ id: p.id as string, name: p.name as string, email: String(p.email ?? '') })).sort((a, b) => a.name.localeCompare(b.name))
}
const adsOf = (x: unknown) => { const s = x as { prefixes?: unknown; customerId?: unknown } | null; return { prefixes: Array.isArray(s?.prefixes) ? s.prefixes.filter((p): p is string => typeof p === 'string') : [], account: typeof s?.customerId === 'string' ? s.customerId : '' } }

/** Everything the setup compares with. Throws when something cannot be read, so "not readable" is never shown as "not there yet". */
export async function liveNow(c: Pick<Ctx, 'series' | 'homeId' | 'event'>): Promise<Now> {
  const id = c.event.id, [site, sites, details, banner, tools, seo, homeSeo, ads, homeAds, alerts, start, inSetup, base, profile, connection, mail] = await Promise.all([
    siteByAnchor(id), allSites(), liveDetails(), liveVersion(id, BANNER_KIND), liveVersion(id, TRACKING_KIND), liveVersion(id, SEO_KIND), liveVersion(c.homeId, SEO_KIND), liveVersion(id, ADS_KIND), liveVersion(c.homeId, ADS_KIND), liveVersion(id, ALERTS_KIND),
    alertsStart(id), websitesInSetup(), table().select('checked_at').eq('event_id', id).eq('path', '__pages__').maybeSingle(), siteProfile(id), adsConnectionStatus().catch(() => ({ client: false, connected: false })), liveVersion(c.homeId, SUMMARY_KIND),
  ])
  if (base.error) throw new Error('The saved starting point could not be read.')
  const d = details.get(id), registered = !!site?.siteUrl && !!d, source = registered ? id : c.homeId      // before it is registered, the people of the series are shown: they are copied
  const editions = sites.filter(s => s.anchorId !== id && s.anchorId !== c.homeId && !s.archived && details.get(s.anchorId)?.series === c.series.key)
  const [approvers, told, others] = await Promise.all([people('website_admin_approvers', source), people('website_admin_recipients', source),
    Promise.all(editions.map(async s => adsOf((await liveVersion(s.anchorId, ADS_KIND))?.snapshot).prefixes.map(prefix => ({ name: `${c.series.name} ${details.get(s.anchorId)!.place}`, prefix }))))])
  const settings = { ...EMPTY_OVERRIDES, ...(seo?.snapshot as object | undefined) } as SeoOverrides, org = (homeSeo?.snapshot as SeoOverrides | undefined)?.organization ?? null, mine = adsOf(ads?.snapshot), v = validateAlerts(alerts?.snapshot)
  const where = whereOf(d), facts = eventFacts(c.event, where), on = asSwitch(banner?.snapshot)?.on ?? false, taken = others.flat()
  const team = [...new Map([...approvers, ...told].filter(p => !isSuperAdminEmail(p.email)).map(p => [p.id, { id: p.id, name: p.name }])).values()], plain = (xs: Person[]) => xs.map(p => ({ id: p.id, name: p.name }))
  const daily = validateSummary(mail?.snapshot), email = daily.ok ? { on: daily.value.enabled, to: daily.value.recipients, time: daily.value.send_time_dubai } : { on: false, to: [], time: '' }
  return {
    details: d && site ? { link: siteKey(scopeOf(d.live_url)!), place: d.place, country: d.country, googlePlace: d.google_place ?? '' } : null,
    banner: { on, since: on ? start.since : null }, tools: tools ? asRegister(tools.snapshot).tags : null,
    seo: { event: !!settings.event, org: !!settings.organization, titles: Object.keys(settings.pages), redirects: settings.redirects.map(r => r.from) },
    facts, factsWhy: facts ? '' : !c.event.actual_start_date ? 'the exact days are not in the Staff Portal yet' : !where.place && !where.country && !c.event.public_venue_display ? 'the place is missing' : 'the event is over', org,
    ads: { prefix: mine.prefixes[0] ?? '', account: mine.account || adsOf(homeAds?.snapshot).account, others: taken, connected: connection.connected, suggested: d ? (p => (p && !clash(p, taken) ? p : ''))(suggestPrefix(c.series.short, d.place, d.country, taken)) : '' },
    alerts: { saved: v.ok, on: v.ok && v.value.enabled, from: start.from ?? fairFrom(new Date().toISOString()) }, baseline: (base.data?.checked_at as string | undefined) ?? null, inSetup: inSetup.has(id), email,
    approvers: plain(approvers), told: plain(told), team, code: profile?.repo ? `${profile.repo.owner}/${profile.repo.repo}` : null,
  }
}
