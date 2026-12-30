// event-dates: project-dates-ok — display only: labels each event in the list with eventDays() (event days, else project dates); a missing date never blocks a setup
import { NextRequest, NextResponse } from 'next/server'
import { eventDays } from '@/app/lib/events/event-days'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { canApprove } from '@/app/lib/website-admin/access'
import { logWebsiteAudit } from '@/app/lib/website-admin/audit'
import { getUrl } from '@/app/lib/website-admin/crawl'
import { SERIES, seriesByKey, type Series } from '@/app/lib/website-admin/profiles-list'
import { scopeOf } from '@/app/lib/website-admin/scope'
import { seriesRole } from '@/app/lib/website-admin/series-access'
import { checkDetails, cleanFolder, editionUrl, EVENT_COUNTRIES, foldersIn, suggestFor, type SiteDetails } from '@/app/lib/website-admin/site-details'
import { DETAILS_KIND as KIND, liveDetails, registerEdition } from '@/app/lib/website-admin/site-details-store'
import { allSites } from '@/app/lib/website-admin/sites'
import { markPublished, recordVersion } from '@/app/lib/website-admin/versions'

/* "Set up a website": the team adds an edition of a series, someone else approves it. No administrator, code change or deploy is needed. Works on the role a person has on the page of the series.
   GET  ?series=worldaishow.com                                          -> events, folders, countries, editions and what waits for approval
   POST { series, action: 'check', folder }                              -> does this address open as a website of its own?
   POST { series, action: 'submit', event_id, folder, place, country }   -> new edition, or a correction to one; waits for approval
   POST { series, action: 'approve' | 'reject', version_id }             -> approvers, never one's own request (platform admins excepted); 'reject' also withdraws one's own request
   POST { series, action: 'archive' | 'reopen', event_id }               -> approvers; an archived edition leaves the daily email and its checks stop */
const ID = /^[0-9a-f-]{36}$/i
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })

type Pending = { id: string; event_id: string; snapshot: unknown; created_by: string | null; created_at: string }
async function pendingOf(series: Series): Promise<(Pending & { details: SiteDetails })[]> {
  const { data, error } = await supabaseAdmin.from('website_versions').select('id, event_id, snapshot, created_by, created_at').eq('kind', KIND).eq('status', 'pending').order('created_at')
  if (error) throw new Error('The waiting requests could not be read.')
  return ((data ?? []) as Pending[]).flatMap(p => { const c = checkDetails(p.snapshot); return c.ok && c.value.series === series.key ? [{ ...p, details: c.value }] : [] })
}
const folderOf = (url: string | null) => scopeOf(url)?.base ?? ''

/** An address that does not exist yet is sent to the page of the series, so "it opens" is not enough: it has to stay in its own folder. */
async function opens(series: Series, folder: string): Promise<string | null> {
  try {
    const r = await getUrl(editionUrl(series, folder)), at = scopeOf(r.url)
    if (!r.ok) return `${series.key}${folder} does not open yet (error ${r.status}). Ask the web team to publish it, then try again.`
    return at?.host === series.key && at.base.startsWith(folder) ? null : `${series.key}${folder} does not exist yet: it sends visitors to another page. Ask the web team to publish it, then try again.`
  } catch { return `${series.key}${folder} could not be opened. Try again in a minute.` }
}

/** What stops these details from being used, or null. Checked when they are sent and again when they are approved. */
async function conflict(series: Series, eventId: string, d: SiteDetails, homeId: string): Promise<string | null> {
  const [{ data: ev }, sites] = await Promise.all([supabaseAdmin.from('events').select('id, staff_portal_series_id').eq('id', eventId).maybeSingle(), allSites()])
  if (ev?.staff_portal_series_id !== series.staffPortalSeriesId) return `That event is not part of ${series.name} in the Staff Portal.`
  if (eventId === homeId) return 'That event already holds the series page.'
  const at = (url: string | null) => { const s = scopeOf(url); return s ? s.host + s.base : '' }
  if (sites.some(s => s.anchorId !== eventId && at(s.siteUrl) === at(d.live_url))) return `${series.key}${folderOf(d.live_url)} is already set up for another event.`
  if (sites.some(s => s.anchorId !== eventId && s.currentEventId === eventId)) return 'That event already has a website.'
  if (sites.some(s => s.anchorId === eventId && scopeOf(s.siteUrl)?.host !== series.key && s.siteUrl)) return 'That event already has a website on another address.'
  return opens(series, folderOf(d.live_url))
}

export async function GET(req: NextRequest) {
  const series = seriesByKey(req.nextUrl.searchParams.get('series') ?? SERIES[0].key)
  if (!series) return bad('Unknown series.')
  const session = getSession(req), { role, homeId } = await seriesRole(session, series)
  if (!role) return bad('Not authorized.', 403)
  try {
    const [events, sites, details, pending, html] = await Promise.all([
      supabaseAdmin.from('events').select('id, name, status, actual_start_date, actual_end_date, event_date, end_date').eq('staff_portal_series_id', series.staffPortalSeriesId),
      allSites(), liveDetails(), pendingOf(series), getUrl(`https://${series.key}/`).then(r => (r.ok ? r.text() : '')).catch(() => ''),
    ])
    if (events.error) throw new Error('The events could not be read.')
    const byId = new Map(events.data.map(e => [e.id as string, e])), taken = new Set([...sites.flatMap(s => [s.anchorId, s.currentEventId]), ...pending.map(p => p.event_id)])
    const editions = sites.filter(s => details.get(s.anchorId)?.series === series.key)
    const used = new Set([...editions.map(s => folderOf(s.siteUrl)), ...pending.map(p => folderOf(p.details.live_url))])
    const staffIds = [...new Set(pending.map(p => p.created_by).filter((x): x is string => !!x))]
    const { data: staff } = staffIds.length ? await supabaseAdmin.from('staff_members').select('id, name').in('id', staffIds) : { data: [] }
    const nameOf = new Map((staff ?? []).map(s => [s.id as string, s.name as string]))
    return NextResponse.json({
      series: { key: series.key, name: series.name }, ready: !!homeId, role, canApprove: canApprove(role), countries: EVENT_COUNTRIES,
      folders: foldersIn(series, html).filter(f => !used.has(f)),
      events: events.data.filter(e => e.status !== 'completed' && !taken.has(e.id as string)).map(e => ({ id: e.id, name: e.name, date: eventDays(e).start, ...suggestFor(series, e.name as string) })),
      editions: editions.map(s => ({ eventId: s.anchorId, eventName: byId.get(s.currentEventId)?.name ?? null, folder: folderOf(s.siteUrl), archived: s.archived, place: details.get(s.anchorId)!.place, country: details.get(s.anchorId)!.country })),
      pending: pending.map(p => ({ id: p.id, eventId: p.event_id, eventName: byId.get(p.event_id)?.name ?? null, folder: folderOf(p.details.live_url), place: p.details.place, country: p.details.country, isNew: !details.has(p.event_id),
        before: details.get(p.event_id) ? { folder: folderOf(details.get(p.event_id)!.live_url), place: details.get(p.event_id)!.place, country: details.get(p.event_id)!.country } : null,
        by: p.created_by ? nameOf.get(p.created_by) ?? null : null, at: p.created_at, own: !!p.created_by && p.created_by === session?.sid && role !== 'admin' })),
    })
  } catch (e) { return bad(e instanceof Error ? e.message : 'Could not load.', 500) }
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => null) as { series?: string; action?: string; event_id?: string; folder?: string; place?: string; country?: string; version_id?: string } | null
  const series = seriesByKey(b?.series)
  if (!b || !series) return bad('Unknown series.')
  const session = getSession(req), { role, homeId } = await seriesRole(session, series), sid = session && ID.test(session.sid) ? session.sid : null
  if (!role) return bad('Not authorized.', 403)
  if (!homeId) return bad(`The ${series.name} series page is not in EventPilot yet. That is done once, before the first edition.`, 409)

  if (b.action === 'check') {
    const folder = cleanFolder(series, b.folder)
    if (!folder) return bad(`Write the folder like this: ${series.key}/vietnam/.`)
    const problem = await opens(series, folder)
    return problem ? bad(problem, 409) : NextResponse.json({ ok: true, folder })
  }

  const eventId = b.event_id ?? ''
  try {
    if (b.action === 'submit') {
      if (!ID.test(eventId)) return bad('Choose the event.')
      const folder = cleanFolder(series, b.folder), c = checkDetails({ series: series.key, live_url: folder && editionUrl(series, folder), place: b.place, country: b.country })
      if (!c.ok) return bad(c.error)
      const [waiting, live] = await Promise.all([pendingOf(series), liveDetails([eventId])])
      if (waiting.some(p => p.event_id === eventId || p.details.live_url === c.value.live_url)) return bad('This event or address is already waiting for approval.', 409)
      const before = live.get(eventId) ?? null
      if (before && JSON.stringify(before) === JSON.stringify(c.value)) return bad('Nothing has changed.')
      const problem = await conflict(series, eventId, c.value, homeId)
      if (problem) return bad(problem, 409)
      const v = await recordVersion({ eventId, kind: KIND, snapshot: c.value, createdBy: sid, status: 'pending' })
      if (!v) return bad('Could not save.', 500)
      await logWebsiteAudit(req, { eventId, action: 'website_setup_submitted', targetType: 'website_version', targetId: v.id, before, after: c.value })
      return NextResponse.json({ ok: true, message: 'Sent for approval.' })
    }

    if (b.action === 'reject') {
      const p = (await pendingOf(series)).find(x => x.id === b.version_id)
      if (!p) return bad('That request is no longer waiting.', 409)
      const own = !!sid && p.created_by === sid
      if (!own && !canApprove(role)) return bad('Only an approver can do this.', 403)
      const { data, error } = await supabaseAdmin.from('website_versions').update({ status: 'rejected', approved_by: sid }).eq('id', p.id).eq('status', 'pending').select('id')
      if (error || !data?.length) return bad('Could not reject it.', 500)
      await logWebsiteAudit(req, { eventId: p.event_id, action: own ? 'website_setup_withdrawn' : 'website_setup_rejected', targetType: 'website_version', targetId: p.id })
      return NextResponse.json({ ok: true, message: own ? 'Withdrawn. Nothing was changed.' : 'Rejected. Nothing was changed.' })
    }

    if (!canApprove(role)) return bad('Only an approver can do this.', 403)

    if (b.action === 'archive' || b.action === 'reopen') {
      if (!ID.test(eventId) || (await liveDetails([eventId])).get(eventId)?.series !== series.key) return bad('That website is not an edition of this series.', 404)
      const to = b.action === 'archive' ? 'archived' : 'in_progress'
      if (!(await logWebsiteAudit(req, { eventId, action: `website_${b.action === 'archive' ? 'archived' : 'reopened'}`, targetType: 'website', targetId: eventId, after: { commissioning_state: to } }))) return bad('Could not record the change, so nothing was changed.', 500)
      const { error } = await supabaseAdmin.from('event_sites').update({ commissioning_state: to, updated_at: new Date().toISOString() }).eq('event_id', eventId)
      return error ? bad('Could not save.', 500) : NextResponse.json({ ok: true, message: to === 'archived' ? 'Archived. It is no longer in the daily email.' : 'Active again. It is back in the daily email.' })
    }

    if (b.action !== 'approve') return bad('Unknown action.')
    const p = (await pendingOf(series)).find(x => x.id === b.version_id)
    if (!p) return bad('That request is no longer waiting.', 409)
    if (role !== 'admin' && p.created_by === sid) return bad('Someone else has to approve your own request.', 403)
    const problem = await conflict(series, p.event_id, p.details, homeId)
    if (problem) return bad(problem, 409)
    if (!(await logWebsiteAudit(req, { eventId: p.event_id, action: 'website_setup_approve_started', targetType: 'website_version', targetId: p.id, before: (await liveDetails([p.event_id])).get(p.event_id) ?? null, after: p.details }))) return bad('Could not record the approval, so nothing was changed.', 500)
    await registerEdition(p.event_id, p.details, homeId, sid)
    if (!(await markPublished(p.id, sid))) return bad('Could not finish. Nothing is lost: approve it again.', 500)
    await logWebsiteAudit(req, { eventId: p.event_id, action: 'website_setup_approved', targetType: 'website_version', targetId: p.id })
    return NextResponse.json({ ok: true, message: `${series.name} ${p.details.place} is set up. It is in the next daily email.` })
  } catch (e) { return bad(e instanceof Error ? e.message : 'Something went wrong.', 500) }
}
