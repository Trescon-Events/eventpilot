import { NextRequest, NextResponse } from 'next/server'
import { eventDays, eventEnded, strictEventDays } from '@/app/lib/events/event-days'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession, type TcsSession } from '@/app/lib/access/session'
import { getGlobalSecretStatus, GLOBAL_SECRET_IDS, setGlobalSecret } from '@/app/lib/integrations/global-secrets'
import { canApprove, websiteRole } from '@/app/lib/website-admin/access'
import { logWebsiteAudit } from '@/app/lib/website-admin/audit'
import { SERIES, seriesByKey } from '@/app/lib/website-admin/profiles-list'
import { scopeOf } from '@/app/lib/website-admin/scope'
import { ARCHIVE_KIND, archiveFolder, checkArchiveFolder, editionYear, type Archive } from '@/app/lib/website-admin/site-archive'
import { archiveIsLive, findFrozen, folderTaken, removedArchives, stillFrozen, liveArchives, testPagesKey } from '@/app/lib/website-admin/site-archive-store'
import { liveDetails } from '@/app/lib/website-admin/site-details-store'
import { allSites } from '@/app/lib/website-admin/sites'
import { markPublished, recordVersion } from '@/app/lib/website-admin/versions'
// event-dates: project-dates-ok — shows each event's date with eventDays(); whether an event has finished uses the real event days only (strictEventDays)

/* Post-event: archive a finished edition with one click and start the next one. For the approvers of the website (the web developer) and platform admins. The website itself is never changed.
   GET                                                                          -> websites of a series, their archives, and the events that can come next
   The screen runs the archive as separate calls, so that the progress it shows is real: check_address, find_version, archive (with the version found), set_next, then check until it is online.
   POST { action: 'check_address', event_id, folder } / { action: 'find_version', event_id }  -> nothing is changed
   POST { action: 'archive', event_id, folder, origin?, next_event_id? }        -> freezes the live version under the new folder and moves the website to its next event
   POST { action: 'set_next', event_id, next_event_id }                         -> only the second half, when the next event was not known yet
   POST { action: 'remove', event_id, at }                                      -> takes an archive offline again (its frozen version stays in Cloudflare)
   POST { action: 'put_back', event_id, at }                                    -> puts a removed archive online again
   POST { action: 'check', event_id, at }                                       -> is the archive online?
   POST { action: 'save_key', value }                                           -> platform admins: the read-only Cloudflare key, tested before it is saved, never shown again */
const ID = /^[0-9a-f-]{36}$/i
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })
type Ev = { id: string; name: string; status: string; staff_portal_series_id: string | null; timezone: string | null; actual_start_date: string | null; actual_end_date: string | null; event_date: string | null; end_date: string | null }
const COLS = 'id, name, status, staff_portal_series_id, timezone, actual_start_date, actual_end_date, event_date, end_date'

/** The editions of every series, with what this person may do. */
async function load(session: TcsSession | null) {
  const [sites, details] = await Promise.all([allSites(), liveDetails()])
  const editions = sites.filter(s => { const d = details.get(s.anchorId); return d && scopeOf(d.live_url)?.base === scopeOf(s.siteUrl)?.base })
  const roles = await Promise.all(editions.map(s => websiteRole(session, s.anchorId)))
  const { data: events, error } = await supabaseAdmin.from('events').select(COLS).in('staff_portal_series_id', SERIES.map(s => s.staffPortalSeriesId))
  if (error) throw new Error('The events could not be read.')
  const taken = new Set(sites.flatMap(s => [s.anchorId, s.currentEventId]))
  return { editions: editions.map((s, i) => ({ s, d: details.get(s.anchorId)!, role: roles[i] })).filter(x => x.role), events: (events ?? []) as Ev[], free: (e: Ev) => !taken.has(e.id) && e.status !== 'completed' && e.status !== 'closed' && e.status !== 'cancelled' }
}

export async function GET(req: NextRequest) {
  const session = getSession(req)
  if (!session) return bad('Not signed in.', 401)
  try {
    const { editions, events, free } = await load(session)
    const [archives, key] = await Promise.all([liveArchives(editions.map(e => e.s.anchorId)), getGlobalSecretStatus(GLOBAL_SECRET_IDS.cloudflarePagesReadTrescon)])
    const removed = new Map(await Promise.all(editions.map(async ({ s }) => [s.anchorId, await removedArchives(s.anchorId, archives.get(s.anchorId) ?? [])] as const)))
    const byId = new Map(events.map(e => [e.id, e])), now = new Date()
    return NextResponse.json({
      isAdmin: !!session.adm, key: { configured: key.configured, updatedAt: key.updatedAt, updatedByName: key.updatedByName },
      websites: editions.filter(e => !e.s.archived).map(({ s, d, role }) => {
        const series = seriesByKey(d.series)!, ev = byId.get(s.currentEventId), base = scopeOf(s.siteUrl)!.base, end = ev ? strictEventDays(ev).end : null, mine = archives.get(s.anchorId) ?? [], year = editionYear(ev?.name ?? '', end)
        return { id: s.anchorId, title: `${series.name} ${d.place}`, domain: series.key, base, canArchive: canApprove(role), event: ev ? { id: ev.id, name: ev.name, date: eventDays(ev).start, finished: eventEnded(end, now, ev.timezone) } : null,
          alreadyArchived: mine.some(a => a.event_id === s.currentEventId), suggestion: year ? archiveFolder(base, year) : '', archives: mine.map(a => ({ at: a.at, label: a.label, made_at: a.made_at })), removed: (removed.get(s.anchorId) ?? []).map(a => ({ at: a.at, label: a.label })),
          next: events.filter(e => e.staff_portal_series_id === series.staffPortalSeriesId && free(e)).sort((a, b) => Number(b.name.includes(d.place)) - Number(a.name.includes(d.place)) || a.name.localeCompare(b.name)).map(e => ({ id: e.id, name: e.name, date: eventDays(e).start })) }
      }),
    })
  } catch (e) { return bad(e instanceof Error ? e.message : 'Could not load.', 500) }
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => null) as { action?: string; event_id?: string; folder?: string; origin?: string; next_event_id?: string | null; at?: string; value?: string } | null
  const session = getSession(req)
  if (!session || !b) return bad('Not signed in.', 401)
  const sid = ID.test(session.sid) ? session.sid : null
  try {
    if (b.action === 'save_key') {
      if (!session.adm) return bad('Only an administrator can save the key.', 403)
      const value = b.value?.trim() ?? ''
      if (!value || value.length > 400) return bad('Paste the key.')
      const problem = await testPagesKey(SERIES[0].cloudflareAccount, value)
      if (problem) return bad(problem)
      await setGlobalSecret(GLOBAL_SECRET_IDS.cloudflarePagesReadTrescon, 'Cloudflare Pages, read only (Websites > Post-event)', value, sid)
      await logWebsiteAudit(req, { eventId: null, action: 'cloudflare_pages_key_saved', targetType: 'integration', targetId: GLOBAL_SECRET_IDS.cloudflarePagesReadTrescon })   // never the value
      return NextResponse.json({ ok: true, message: 'Key tested and saved. It is not shown again.' })
    }

    if (!ID.test(b.event_id ?? '')) return bad('Choose the website.')
    const { editions, events, free } = await load(session), hit = editions.find(e => e.s.anchorId === b.event_id)
    if (!hit) return bad('Not authorized.', 403)
    const { s, d, role } = hit, series = seriesByKey(d.series)!, eventId = s.anchorId, base = scopeOf(s.siteUrl)!.base, title = `${series.name} ${d.place}`
    const mine = (await liveArchives([eventId])).get(eventId) ?? []

    if (b.action === 'check') return mine.some(a => a.at === b.at) ? NextResponse.json({ live: await archiveIsLive(series, b.at!) }) : bad('There is no such archive.', 404)
    if (!canApprove(role)) return bad('Only an approver of this website can do this.', 403)

    const next = b.next_event_id ? events.find(e => e.id === b.next_event_id && e.staff_portal_series_id === series.staffPortalSeriesId && free(e)) : null
    if (b.next_event_id && !next) return bad('That event cannot be the next edition: it is finished, or it already has a website.')
    const moveOn = async (e: Ev) => {
      if (!(await logWebsiteAudit(req, { eventId, action: 'edition_changed', targetType: 'website', targetId: eventId, before: { current_event_id: s.currentEventId }, after: { current_event_id: e.id } }))) return false
      return !(await supabaseAdmin.from('event_sites').update({ current_event_id: e.id, updated_at: new Date().toISOString() }).eq('event_id', eventId)).error
    }
    const save = async (archives: Archive[], action: string, note: string) => {
      if (!(await logWebsiteAudit(req, { eventId, action: `${action}_started`, targetType: 'website', targetId: eventId, before: { archives: mine }, after: { archives }, note }))) return false
      const v = await recordVersion({ eventId, kind: ARCHIVE_KIND, snapshot: { archives }, note, createdBy: sid, status: 'pending' })
      if (!v || !(await markPublished(v.id, sid))) return false
      await logWebsiteAudit(req, { eventId, action, targetType: 'website_version', targetId: v.id, note })
      return true
    }

    if (b.action === 'set_next') {
      if (!next) return bad('Choose the next event.')
      if (!mine.some(a => a.event_id === s.currentEventId)) return bad('Archive the finished edition first.', 409)
      return (await moveOn(next)) ? NextResponse.json({ ok: true, message: `${title} now belongs to ${next.name}.` }) : bad('Could not save. Nothing was changed.', 500)
    }
    if (b.action === 'remove') {
      const gone = mine.find(a => a.at === b.at)
      if (!gone) return bad('There is no such archive.', 404)
      return (await save(mine.filter(a => a !== gone), 'edition_archive_removed', `${series.key}${gone.at}`)) ? NextResponse.json({ ok: true, message: `Removed. ${series.key}${gone.at} goes offline within about five minutes.` }) : bad('Could not save. Nothing was changed.', 500)
    }
    if (b.action === 'put_back') {
      const back = (await removedArchives(eventId, mine)).find(a => a.at === b.at)
      if (!back) return bad('There is no such archive.', 404)
      if (await folderTaken(series, base, back.at)) return bad(`${series.key}${back.at} is in use by something else now.`, 409)
      return (await save([...mine, back], 'edition_archive_put_back', `${series.key}${back.at}`)) ? NextResponse.json({ ok: true, message: `Put back. ${series.key}${back.at} is online again within about five minutes.` }) : bad('Could not save. Nothing was changed.', 500)
    }
    if (!['archive', 'check_address', 'find_version'].includes(b.action ?? '')) return bad('Unknown action.')

    const current = events.find(e => e.id === s.currentEventId)
    if (!current) return bad('The current event of this website could not be read.', 409)
    if (mine.some(a => a.event_id === current.id)) return bad('This edition is already archived.', 409)
    if (b.action === 'find_version') return NextResponse.json({ ok: true, origin: await findFrozen(series, base) })
    const f = checkArchiveFolder(base, b.folder)
    if (!f.ok) return bad(f.error)
    if (mine.some(a => a.at === f.folder) || await folderTaken(series, base, f.folder)) return bad(`${series.key}${f.folder} is already in use. Choose another address.`, 409)
    if (b.action === 'check_address') return NextResponse.json({ ok: true, at: f.folder })
    if (b.origin && !(await stillFrozen(series, base, b.origin))) return bad('A new version of the website was published in the meantime. Nothing was changed; start again.', 409)
    const origin = b.origin || await findFrozen(series, base)
    const label = /\b20\d\d\b/.test(current.name) ? current.name : `${current.name} ${f.folder.match(/20\d\d/)?.[0]}`
    if (!(await save([...mine, { at: f.folder, from: base, origin, label, event_id: current.id, made_at: new Date().toISOString() }], 'edition_archived', `${series.key}${f.folder}`))) return bad('Could not save. Nothing was changed.', 500)
    const moved = next ? await moveOn(next) : null
    return NextResponse.json({ ok: true, at: f.folder, message: moved === false ? 'The archive is made, but the next event could not be saved. Choose it again below.' : 'The archive is made. It is online within about five minutes.' })
  } catch (e) { return bad(e instanceof Error ? e.message : 'Something went wrong.', 500) }
}
