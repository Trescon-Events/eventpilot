import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { strictEventDays } from '@/app/lib/events/event-days'
import { canApprove } from '@/app/lib/website-admin/access'
import { logWebsiteAudit } from '@/app/lib/website-admin/audit'
import { getUrl } from '@/app/lib/website-admin/crawl'
import { SERIES, seriesByKey } from '@/app/lib/website-admin/profiles-list'
import { seriesRole } from '@/app/lib/website-admin/series-access'
import { plainError } from '@/app/lib/website-admin/plain-error'
import { cancelSetup, correctChoice, launchSetup, saveWebsite, workOn, type Refusal } from '@/app/lib/website-admin/setup-actions'
import { blocker, finished, headline, oldLooks, PARTS, PROOFS, SETTLED, type Choices, type JobKey, type PartKey, type SetupState } from '@/app/lib/website-admin/setup-flow'
import { bannerFiles, lookAtAds, lookAtCookies, lookAtForms, lookAtGoogle, lookAtWebsite } from '@/app/lib/website-admin/setup-look'
import { changeSetup, here, liveNow, loadSetup, setupContext, type Ctx } from '@/app/lib/website-admin/setup-store'
import { EVENT_COUNTRIES, foldersIn, suggestFor, suggestPlace } from '@/app/lib/website-admin/site-details'
import { liveDetails } from '@/app/lib/website-admin/site-details-store'
import { marksInSetup } from '@/app/lib/website-admin/site-in-setup'
import { folderOf, waitingDetails } from '@/app/lib/website-admin/site-register'
import { allSites, siteByAnchor } from '@/app/lib/website-admin/sites'
import { cleanChoice } from '@/app/lib/website-admin/setup-clean'
import { fetchDaily } from '@/app/lib/website-admin/visit-alerts'

/* The guided setup of a website (Websites > Set up a website). Approvers of the series do all of it alone; an editor can look, and can ask for a new website through ../new-website.
   GET                              -> the events a website can be set up for, unfinished setups, requests from editors
   GET  ?event_id=X                 -> the setup of this event: what is saved, and what is live right now
   GET  ?preview=worldaishow.com    -> the files of the live cookie banner, for the preview
   POST {event_id, action, ...}:
     check {link, country}          -> which published website is this link; nothing is saved
     website {link, place, country, google_place} -> registers the website (or saves a correction) and starts the setup. It stays out of the daily email and checks until it goes live
     look {part}                    -> reads the website for one step (up to about 90 seconds) and keeps the result
     save {part, value, rev}        -> keeps the choices of one step; refused when somebody else changed that step since
     step {step}                    -> how far the person has come
     launch {seen}                  -> starts to go live; refused when the list is not the one the person ticked
     job {job} | skip {job} | aside {job} | again {job} | correct {job, old | who | later} | finish | reopen | cancel
     here                           -> who else has this setup open, and whether something was saved since
     visits                         -> did visits arrive in Google Analytics yesterday?
   Nothing on a website changes before 'job'. */
export const maxDuration = 180
const ID = /^[0-9a-f-]{36}$/i
const bad = (error: string, status = 400, more: object = {}) => NextResponse.json({ error, ...more }, { status })
const said = (e: unknown) => { console.error('[website-setup]', e instanceof Error ? e.message : e); return bad(plainError(e, 'That did not work. Try again in a moment.'), 500) }

async function list(req: NextRequest) {
  const session = getSession(req), out = { canApprove: false, events: [] as object[], requests: [] as object[], series: [] as string[] }; let any = false
  const [sites, details, marks, open] = await Promise.all([allSites(), liveDetails(), marksInSetup(), supabaseAdmin.from('website_content_state').select('event_id, findings, checked_at').eq('path', '__setup__')])
  if (open.error) throw new Error('The unfinished setups could not be read.')
  const setups = new Map((open.data ?? []).map(r => [r.event_id as string, r.findings as SetupState]))
  for (const series of SERIES) {
    const { role, homeId } = await seriesRole(session, series); if (!role) continue
    any = true; out.canApprove ||= canApprove(role); out.series.push(series.name)
    const [{ data: events, error }, waiting] = await Promise.all([supabaseAdmin.from('events').select('id, name, status, actual_start_date, actual_end_date').eq('staff_portal_series_id', series.staffPortalSeriesId), waitingDetails(series)])
    if (error) throw new Error('The events could not be read.')
    const serving = new Set(sites.filter(s => s.currentEventId !== s.anchorId).map(s => s.currentEventId)), name = new Map(events.map(e => [e.id as string, e.name as string]))
    for (const e of events) {
      const id = e.id as string, site = sites.find(s => s.anchorId === id), s = setups.get(id), mark = marks.get(id); if (id === homeId || serving.has(id) || site?.archived || (e.status === 'completed' && !site) || (site && !details.has(id) && !s && !mark)) continue
      out.events.push({ id, name: e.name, date: strictEventDays(e).start, state: mark || (s && !finished(s)) ? 'open' : site ? 'live' : 'new', step: s?.step ?? 1, by: (s?.startedBy ?? mark?.by) || null, launching: !!s?.launch && !s.done, almost: s?.done && !finished(s) ? headline('', s.launch?.jobs ?? []) : '' })
    }
    const ids = [...new Set(waiting.map(w => w.created_by).filter((x): x is string => !!x))], { data: staff } = ids.length ? await supabaseAdmin.from('staff_members').select('id, name').in('id', ids) : { data: [] }
    for (const w of waiting) out.requests.push({ id: w.id, series: series.key, eventId: w.event_id, event: name.get(w.event_id) ?? w.details.place, link: `${series.key}${folderOf(w.details.live_url)}`, by: (staff ?? []).find(p => p.id === w.created_by)?.name ?? null, at: w.created_at, own: w.created_by === session?.sid })
  }
  return any ? NextResponse.json(out) : bad('Not authorized.', 403)
}

async function view(c: Ctx, extra: object = {}) {
  const [now, saved, waiting, site] = await Promise.all([liveNow(c), loadSetup(c.event.id), waitingDetails(c.series), siteByAnchor(c.event.id)]), guess = suggestFor(c.series, c.event.name), asked = waiting.find(w => w.event_id === c.event.id) ?? null, { start, end } = strictEventDays(c.event)
  const first = now.details ?? { link: asked ? `${c.series.key}${folderOf(asked.details.live_url)}` : '', place: asked?.details.place ?? guess.place, country: asked?.details.country ?? guess.country, googlePlace: asked?.details.google_place ?? '' }
  let link = first.link
  if (!link) {
    const used = new Set((await allSites()).map(s => folderOf(s.siteUrl))), html = await getUrl(`https://${c.series.key}/`).then(r => (r.ok ? r.text() : '')).catch(() => ''), words = `${guess.place} ${guess.country}`.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
    const f = foldersIn(c.series, html).filter(x => !used.has(x)).find(x => x.split('/').filter(Boolean).every(p => p.split('-').every(w => words.includes(w)))); link = f ? c.series.key + f : ''
  }
  return NextResponse.json({
    me: c.me, canEdit: canApprove(c.role), event: { id: c.event.id, name: c.event.name, start, end, venue: c.event.public_venue_display?.trim() ?? '' }, series: { key: c.series.key, name: c.series.name, short: c.series.short }, countries: EVENT_COUNTRIES,
    first: { ...first, link, place_suggested: suggestPlace(first.country, [c.event.name]).place }, now, registered: !!site && !!now.details, state: saved?.state ?? null, rev: saved?.rev ?? 0, old: saved && !saved.state.launch ? oldLooks(saved.state.looks, Date.now()) : [], ...extra,
  })
}

export async function GET(req: NextRequest) {
  try {
    const preview = req.nextUrl.searchParams.get('preview'), eventId = req.nextUrl.searchParams.get('event_id')
    if (preview !== null) {
      const series = seriesByKey(preview); if (!series || !(await seriesRole(getSession(req), series)).role) return bad('Not authorized.', 403)
      const files = await bannerFiles(series); return files ? NextResponse.json(files) : bad('The live banner could not be read.', 502)
    }
    if (eventId === null) return await list(req)
    if (!ID.test(eventId)) return bad('event_id required')
    const c = await setupContext(req, eventId); return 'error' in c ? bad(c.error, c.status) : await view(c)
  } catch (e) { return said(e) }
}

type Body = { event_id?: string; action?: string; link?: string; place?: string; country?: string; google_place?: string; only?: boolean; part?: PartKey; value?: unknown; rev?: number; step?: number; job?: JobKey; seen?: string; old?: unknown; who?: unknown; later?: unknown }
export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => null) as Body | null, eventId = b?.event_id ?? ''
  if (!b || !ID.test(eventId)) return bad('event_id required')
  try {
    const c = await setupContext(req, eventId); if ('error' in c) return bad(c.error, c.status)
    const { series, me } = c, audit = (action: string, note?: string) => logWebsiteAudit(req, { eventId, action, targetType: 'website', targetId: eventId, note })
    if (b.action === 'check') {
      const country = EVENT_COUNTRIES.includes(b.country ?? '') ? b.country! : suggestFor(series, c.event.name).country, w = await lookAtWebsite(series, String(b.link ?? ''), c.event, country); if ('error' in w) return bad(w.error, 409)
      const other = (await allSites()).find(s => s.anchorId !== eventId && s.siteUrl && folderOf(s.siteUrl) === w.folder && s.siteUrl.includes(series.key))
      return other ? bad(`${series.key}${w.folder} is already set up for another event.`, 409) : NextResponse.json(w)
    }
    if (!canApprove(c.role)) return bad('Only an approver can set up a website. Send a request in the first step; an approver continues from there.', 403)

    const answer = async (r: Refusal | { look?: object }) => { if (!('error' in r)) return await view(c, r.look ? { look: r.look } : {}); const { error, status, ...more } = r; return bad(error, status, more) }
    if (b.action === 'website') return await answer(await saveWebsite(req, c, b))
    if (b.action === 'cancel') { const r = await cancelSetup(req, c); return 'error' in r ? bad(r.error, r.status) : NextResponse.json(r) }
    const at = await loadSetup(eventId); if (!at) return bad('Start with the first step.', 409)
    if (b.action === 'here') return NextResponse.json({ others: await here(eventId, me), rev: at.rev })

    if (b.action === 'look') {
      const part = b.part; if (!part || !['cookies', 'forms', 'google', 'ads'].includes(part)) return bad('Unknown step.')
      const look = part === 'cookies' ? await lookAtCookies(c) : part === 'forms' ? await lookAtForms(c) : part === 'google' ? await lookAtGoogle(c, await liveNow(c)) : await lookAtAds(await liveNow(c))
      await changeSetup(eventId, s => ({ ...s, looks: { ...s.looks, [part]: look } }))
      return await view(c)
    }
    if (b.action === 'visits') {
      if (!at.state.done || Date.now() - Date.parse(at.state.done.at) < 86_400_000) return NextResponse.json({ sessions: null })      // figures of a day are complete the day after
      const d = await fetchDaily(eventId, 'generate_lead'); if ('error' in d) return bad('EventPilot can’t read Google Analytics right now. Open this page again tomorrow.', 502)
      return NextResponse.json({ sessions: d.days.at(-1)?.sessions ?? 0 })
    }
    if (b.action === 'save') {
      const part = b.part; if (!part || !PARTS.includes(part)) return bad('Unknown step.')
      const value = cleanChoice(part, b.value); if (!value) return bad('That choice could not be read.')
      let refused = ''
      const r = await changeSetup(eventId, s => {
        refused = ''; if (s.launch) { refused = 'This setup is already going live, so its choices can no longer be changed here.'; return null }
        const stamp = s.stamps[part]; if ((stamp?.rev ?? 0) !== (b.rev ?? 0)) { refused = `${stamp?.byId === me.id ? 'You changed this step in another window' : `${stamp?.by ?? 'Somebody'} changed this step`} in the meantime. The newest choices are shown now.`; return null }
        return { ...s, choices: { ...s.choices, [part]: value } as Partial<Choices>, stamps: { ...s.stamps, [part]: { rev: (stamp?.rev ?? 0) + 1, by: me.name, byId: me.id, at: new Date().toISOString() } } }
      })
      return refused ? bad(refused, 409, { moved: true }) : NextResponse.json({ state: r.state, rev: r.rev })
    }
    if (b.action === 'step') {
      const to = Number(b.step); if (!Number.isInteger(to) || to < 1 || to > 7) return bad('Unknown step.')
      const now = await liveNow(c), stop = PARTS.slice(0, Math.max(0, to - 2)).map(p => blocker(p, at.state, now)).find(Boolean); if (stop) return bad(stop, 409)
      const r = await changeSetup(eventId, s => (s.step >= to ? null : { ...s, step: to })); return NextResponse.json({ state: r.state, rev: r.rev })
    }

    if (b.action === 'launch') return await answer(await launchSetup(req, c, b.seen))
    if (b.action === 'correct') return await answer(await correctChoice(c, b.job, b))
    if (b.action === 'job') { await workOn(req, c, b.job); return await view(c) }
    if (b.action === 'skip' || b.action === 'again') {
      const again = b.action === 'again'
      await changeSetup(eventId, s => { const j = s.launch?.jobs.find(x => x.key === b.job); if (!j || (again ? !['late', 'open', 'failed', 'blocked', 'skipped'].includes(j.state) : !['failed', 'blocked', 'waiting'].includes(j.state)) || (!again && ['join', 'catchUp'].includes(j.key))) return null; Object.assign(j, again ? { state: 'todo', at: null, since: null } : { state: 'skipped' })
        if (again) { s.done = null; const start = s.launch!.jobs.find(x => x.key === 'start'); if (start?.state === 'auto' && PROOFS.includes(j.key)) Object.assign(start, { state: 'todo', detail: '', at: null, since: null }) }      // the starting point waited for this proof
        return s })
      return await view(c)
    }
    if (b.action === 'aside') {
      const j = at.state.launch?.jobs.find(x => x.key === b.job); if (!j?.block) return bad('There is nothing to set aside any more. Try again.', 409)
      if (!(await audit('change_set_aside', `during the website setup; the change was by ${j.block.by}`))) return bad('This could not be written to the activity log, so nothing was changed.', 500)
      const { error } = await supabaseAdmin.from('website_versions').update({ status: 'rejected', approved_by: c.sid }).eq('id', j.block.id).eq('event_id', eventId).eq('status', 'pending'); if (error) return bad('The change could not be set aside.', 500)
      await changeSetup(eventId, s => { const x = s.launch?.jobs.find(y => y.key === b.job); if (!x) return null; x.state = 'todo'; delete x.block; return s })
      return await view(c)
    }
    if (b.action === 'finish') {
      if (!at.state.launch || at.state.launch.jobs.some(j => !SETTLED.includes(j.state))) return bad('Not everything is finished yet.', 409)
      if (!at.state.done) await audit('website_setup_finished')
      await changeSetup(eventId, s => (s.done ? null : { ...s, prior: undefined, done: { at: new Date().toISOString(), by: me.name } })); return await view(c)
    }
    if (b.action === 'reopen') {      // look at everything again, for example after the web team changed something; what is live stays live
      if (!at.state.done) return bad('This setup is still open.', 409)
      await changeSetup(eventId, s => ({ ...s, prior: { looks: s.looks, choices: s.choices, launch: s.launch, done: s.done }, step: 7, looks: {}, launch: null, done: null })); await audit('website_setup_reopened'); return await view(c)
    }
    return bad('Unknown action.')
  } catch (e) { return said(e) }
}
