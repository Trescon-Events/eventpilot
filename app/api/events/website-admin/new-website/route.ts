// event-dates: project-dates-ok — display only: labels each event in the list with eventDays() (event days, else project dates); a missing date never blocks a setup
import { NextRequest, NextResponse } from 'next/server'
import { eventDays } from '@/app/lib/events/event-days'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { canApprove } from '@/app/lib/website-admin/access'
import { logWebsiteAudit } from '@/app/lib/website-admin/audit'
import { getUrl } from '@/app/lib/website-admin/crawl'
import { SERIES, seriesByKey } from '@/app/lib/website-admin/profiles-list'
import { scopeOf } from '@/app/lib/website-admin/scope'
import { seriesRole } from '@/app/lib/website-admin/series-access'
import { checkDetails, editionUrl, EVENT_COUNTRIES, foldersIn, suggestFor } from '@/app/lib/website-admin/site-details'
import { conflict, findWebsite, folderOf, waitingDetails } from '@/app/lib/website-admin/site-register'
import { DETAILS_KIND as KIND, liveDetails, registerEdition } from '@/app/lib/website-admin/site-details-store'
import { allSites } from '@/app/lib/website-admin/sites'
import { markPublished, recordVersion, sameJson } from '@/app/lib/website-admin/versions'

/* Requests for a new website. An approver sets a website up alone, in the guided setup (../setup); an editor can only ask, and an approver continues from there. Also retires a website and makes it active again. Works on the role a person has on the page of the series.
   GET  ?series=worldaishow.com                                          -> events, folders, countries, editions and what waits for approval
   POST { series, action: 'check', link, event_id }                      -> which published website is this link, and is it free to set up?
   POST { series, action: 'submit', event_id, link, place, country }     -> new edition, or a correction to one; waits for approval
   POST { series, action: 'approve' | 'reject', version_id }             -> approvers, also their own request (Madhu, 1 Jan 2027: no second person is needed); 'reject' also withdraws one's own request
   POST { series, action: 'archive' | 'reopen', event_id }               -> approvers; an archived edition leaves the daily email and its checks stop */
const ID = /^[0-9a-f-]{36}$/i
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })

export async function GET(req: NextRequest) {
  const series = seriesByKey(req.nextUrl.searchParams.get('series') ?? SERIES[0].key)
  if (!series) return bad('Unknown series.')
  const session = getSession(req), { role, homeId } = await seriesRole(session, series)
  if (!role) return bad('Not authorized.', 403)
  try {
    const [events, sites, details, pending, html] = await Promise.all([
      supabaseAdmin.from('events').select('id, name, status, actual_start_date, actual_end_date, event_date, end_date').eq('staff_portal_series_id', series.staffPortalSeriesId),
      allSites(), liveDetails(), waitingDetails(series), getUrl(`https://${series.key}/`).then(r => (r.ok ? r.text() : '')).catch(() => ''),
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
        by: p.created_by ? nameOf.get(p.created_by) ?? null : null, at: p.created_at, own: !!p.created_by && p.created_by === session?.sid && !canApprove(role) })),
    })
  } catch (e) { return bad(e instanceof Error ? e.message : 'Could not load.', 500) }
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => null) as { series?: string; action?: string; event_id?: string; link?: string; place?: string; country?: string; google_place?: string; version_id?: string } | null
  const series = seriesByKey(b?.series)
  if (!b || !series) return bad('Unknown series.')
  const session = getSession(req), { role, homeId } = await seriesRole(session, series), sid = session && ID.test(session.sid) ? session.sid : null
  if (!role) return bad('Not authorized.', 403)
  if (!homeId) return bad(`The ${series.name} series page is not in EventPilot yet. That is done once, before the first edition.`, 409)

  if (b.action === 'check') {
    const w = await findWebsite(series, b.link)
    if ('error' in w) return bad(w.error, 409)
    if ((await allSites()).some(s => s.anchorId !== b.event_id && scopeOf(s.siteUrl)?.host === series.key && folderOf(s.siteUrl) === w.folder)) return bad(`${series.key}${w.folder} is already set up for another event.`, 409)
    return NextResponse.json({ ok: true, ...w, message: 'The website is published.' })
  }

  const eventId = b.event_id ?? ''
  try {
    if (b.action === 'submit') {
      if (!ID.test(eventId)) return bad('Choose the event.')
      const w = await findWebsite(series, b.link)
      if ('error' in w) return bad(w.error, 409)
      const c = checkDetails({ series: series.key, live_url: editionUrl(series, w.folder), place: b.place, country: b.country, google_place: b.google_place })
      if (!c.ok) return bad(c.error)
      const [waiting, live] = await Promise.all([waitingDetails(series), liveDetails([eventId])])
      if (waiting.some(p => p.event_id === eventId || p.details.live_url === c.value.live_url)) return bad('This event or address is already waiting for approval.', 409)
      const before = live.get(eventId) ?? null
      if (before && sameJson(before, c.value)) return bad('Nothing has changed.')
      const problem = await conflict(series, eventId, c.value, homeId)
      if (problem) return bad(problem, 409)
      const v = await recordVersion({ eventId, kind: KIND, snapshot: c.value, createdBy: sid, status: 'pending' })
      if (!v) return bad('Could not save.', 500)
      await logWebsiteAudit(req, { eventId, action: 'website_setup_submitted', targetType: 'website_version', targetId: v.id, before, after: c.value })
      return NextResponse.json({ ok: true, message: 'Sent for approval.' })
    }

    if (b.action === 'reject') {
      const p = (await waitingDetails(series)).find(x => x.id === b.version_id)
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
      return error ? bad('Could not save.', 500) : NextResponse.json({ ok: true, message: to === 'archived' ? 'Retired. It is no longer in the daily email.' : 'Active again. It is back in the daily email.' })
    }

    if (b.action !== 'approve') return bad('Unknown action.')
    const p = (await waitingDetails(series)).find(x => x.id === b.version_id)
    if (!p) return bad('That request is no longer waiting.', 409)
    const problem = await conflict(series, p.event_id, p.details, homeId)
    if (problem) return bad(problem, 409)
    if (!(await logWebsiteAudit(req, { eventId: p.event_id, action: 'website_setup_approve_started', targetType: 'website_version', targetId: p.id, before: (await liveDetails([p.event_id])).get(p.event_id) ?? null, after: p.details }))) return bad('Could not record the approval, so nothing was changed.', 500)
    await registerEdition(p.event_id, p.details, homeId, sid)
    if (!(await markPublished(p.id, sid))) return bad('Could not finish. Nothing is lost: try again.', 500)
    await logWebsiteAudit(req, { eventId: p.event_id, action: 'website_setup_approved', targetType: 'website_version', targetId: p.id })
    return NextResponse.json({ ok: true, message: `${series.name} ${p.details.place} is set up. It is in the next daily email.` })
  } catch (e) { return bad(e instanceof Error ? e.message : 'Something went wrong.', 500) }
}
