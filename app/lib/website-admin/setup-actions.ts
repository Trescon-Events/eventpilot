import type { NextRequest } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { logWebsiteAudit } from './audit'
import { plainError } from './plain-error'
import { blocker, canStart, jobsFor, nextJob, oldLooks, PARTS, targetOf, ticket, type JobKey, type PartKey, type SetupState } from './setup-flow'
import { beforeLaunch, runJob, type Outcome } from './setup-launch'
import { lookAtWebsite, type WebsiteLook } from './setup-look'
import { changeSetup, createSetup, dropSetup, liveNow, loadSetup, type Ctx } from './setup-store'
import { checkDetails, editionUrl } from './site-details'
import { DETAILS_KIND, liveDetails, registerEdition } from './site-details-store'
import { leaveSetup, markInSetup, markLaunched, websitesInSetup } from './site-in-setup'
import { conflict, waitingDetails } from './site-register'
import { siteByAnchor } from './sites'
import { publishSetting } from './versions'

/* The guided setup: what changes something. Used by the API route (setup/route.ts), which checks who is asking first. Every action can be asked for again after a failure half-way. */
export type Refusal = { error: string; status: number; moved?: true; step?: number }
const no = (error: string, status = 409, more: Partial<Refusal> = {}): Refusal => ({ error, status, ...more })

/** Registers the website, or saves a correction. Safe to run again: each part finds out what is already there. */
export async function saveWebsite(req: NextRequest, c: Ctx, b: { link?: string; place?: string; country?: string; google_place?: string; only?: boolean }): Promise<Refusal | { look: WebsiteLook }> {
  const { series, homeId, sid, event: { id: eventId } } = c, w = await lookAtWebsite(series, String(b.link ?? ''), c.event, String(b.country ?? '')); if ('error' in w) return no(w.error)
  const venue = c.event.public_venue_display?.trim(), d = checkDetails({ series: series.key, live_url: editionUrl(series, w.folder), place: b.place, country: b.country, google_place: venue ? '' : b.google_place }); if (!d.ok) return no(d.error, 400)
  if (!venue && !d.value.google_place) return no('Write where the event takes place, for example Jakarta, Indonesia.', 400)
  const open = await loadSetup(eventId); if (open?.state.launch && !open.state.done) return no('This setup is already going live, so the website can no longer be changed here.')
  const stop = await conflict(series, eventId, d.value, homeId); if (stop) return no(stop)
  const live = (await liveDetails([eventId])).get(eventId) ?? null, site = await siteByAnchor(eventId), moved = !!live && live.live_url !== d.value.live_url
  if (!site && !(await markInSetup(eventId, c.me.name))) return no('The setup could not be started. Try again.', 500)      // first of all, so that no daily check sees it half registered
  const marked = !site || (await websitesInSetup()).has(eventId)
  // A request by an editor was on this screen and is answered by what the approver saves now.
  const asked = (await waitingDetails(series)).filter(x => x.event_id === eventId && JSON.stringify(checkDetails(x.details)) !== JSON.stringify(d))
  if (asked.length) { const { error } = await supabaseAdmin.from('website_versions').update({ status: 'rejected', approved_by: sid }).in('id', asked.map(x => x.id)).eq('status', 'pending'); if (error) return no('The waiting request could not be answered. Try again.', 500) }
  if (!site || !live || moved) await registerEdition(eventId, d.value, homeId, sid)
  const r = await publishSetting({ eventId, kind: DETAILS_KIND, snapshot: d.value, sid, audit: (id, before) => logWebsiteAudit(req, { eventId, action: 'website_registered', targetType: 'website_version', targetId: id, before, after: d.value }) })
  if (r.state === 'failed' || r.state === 'blocked') return no(r.state === 'failed' ? `${r.error} Try again.` : 'Somebody sent another request for this website just now. Reload the page.')
  if (!open) { if (!b.only || marked) await createSetup(eventId, c.me.name) }      // only = a correction to a live website, without going through the setup
  else if (moved || (live && live.country !== d.value.country)) await changeSetup(eventId, s => ({ ...s, looks: {} }))      // another website: everything is read again
  return { look: w }
}

/** Starts to put it live. `seen` is the list the person ticked: if anything in it is different by now, nothing happens and they look at the new one. */
export async function launchSetup(req: NextRequest, c: Ctx, seen: unknown): Promise<Refusal | object> {
  const eventId = c.event.id, at = await loadSetup(eventId); if (!at) return no('Start with the first step.')
  if (at.state.launch) return { ok: true }
  const now = await liveNow(c), changed = (s: SetupState) => { const last = Object.values(s.stamps).filter(x => x.byId !== c.me.id).sort((a, b) => b.at.localeCompare(a.at))[0], mine = PARTS.map(p => s.stamps[p]?.rev ?? 0).join() === String((seenRevs(seen) ?? []).join()); return no(`${!mine && last ? `${last.by} changed something` : 'Something changed'} since you ticked the box, so nothing went live. Look at the list again.`, 409, { moved: true }) }
  if (oldLooks(at.state.looks, Date.now()).length) return no('EventPilot read the website more than a day ago. It is read again first.', 409, { moved: true })
  if (ticket(at.state, now, c.me.name) !== seen) return changed(at.state)
  const i = PARTS.findIndex(p => blocker(p, at.state, now)); if (i >= 0) return no(blocker(PARTS[i], at.state, now), 409, { step: i + 2 })
  const wrong = await beforeLaunch(c, at.state, now); if (wrong) return no(wrong.error, 409, { step: wrong.step })
  if (!(await markLaunched(eventId))) return no('The start could not be saved, so nothing was changed. Try again.', 500)
  if (!(await logWebsiteAudit(req, { eventId, action: 'website_setup_launched', targetType: 'website', targetId: eventId }))) return no('The start could not be written to the activity log, so nothing was changed.', 500)
  let late = false
  const r = await changeSetup(eventId, s => { late = false; if (s.launch) return null; if (ticket(s, now, c.me.name) !== seen) { late = true; return null } return { ...s, step: 7, launch: { at: new Date().toISOString(), by: c.me.name, jobs: jobsFor(s, now) } } })
  return late ? changed(r.state) : { ok: true }
}
const seenRevs = (seen: unknown): number[] | null => { try { return (JSON.parse(String(seen)) as [number[]])[0] } catch { return null } }

/** After the launch began, only a choice that turned out to be impossible can still be changed (job.fix), and only that one. */
export async function correctChoice(c: Ctx, key: JobKey | undefined, b: { old?: unknown; who?: unknown; later?: unknown }): Promise<Refusal | object> {
  const now = await liveNow(c); let error = 'There is nothing to correct any more.'
  await changeSetup(c.event.id, s => {
    error = 'There is nothing to correct any more.'
    const j = s.launch?.jobs.find(x => x.key === key), fix = j?.fix; if (!j || !fix || !['failed', 'skipped'].includes(j.state)) return null
    const stamp = (p: PartKey) => { s.stamps[p] = { rev: (s.stamps[p]?.rev ?? 0) + 1, by: c.me.name, byId: c.me.id, at: new Date().toISOString() } }
    if (fix.part === 'google') {
      const g = s.looks.google, p = s.choices.google; if (!g || !p) return null
      if (b.later === true) p.items.old = 'later'
      else {
        const to = (b.old ?? {}) as Record<string, unknown>, bad = g.old.filter(o => fix.keys.includes(targetOf(o, p))), ok = (x: unknown): x is string => typeof x === 'string' && g.paths.includes(x) && !fix.keys.includes(x)
        if (!bad.every(o => ok(to[o.from]))) { error = 'Choose another page for every old address.'; return null }
        for (const o of bad) p.old[o.from] = to[o.from] as string
      }
    } else {
      const items = s.choices.forms?.items; if (!items) return null
      if (b.who !== 'self' && !now.team.some(p => p.id === b.who)) { error = 'Choose who gets the task.'; return null }
      for (const k of fix.keys) items[k] = b.who === 'self' ? { do: 'self', who: c.me.id, name: c.me.name } : { do: 'team', who: String(b.who) }
    }
    stamp(fix.part); error = ''; Object.assign(j, { state: 'todo', detail: '', at: null, since: null }); delete j.fix; return s
  })
  return error ? no(error) : { ok: true }
}

/** One piece of work. Claimed in the database first, so two open pages never do the same thing twice. */
export async function workOn(req: NextRequest, c: Ctx, key?: JobKey): Promise<void> {
  const eventId = c.event.id, stamp = new Date().toISOString(); let mine = false
  const { state } = await changeSetup(eventId, s => { mine = false; const j = s.launch && nextJob(s.launch.jobs); if (!j || j.key !== key || !canStart(j, Date.now())) return null; mine = true; Object.assign(j, { state: 'running', at: stamp, since: j.since ?? stamp }); delete j.block; delete j.fix; return s })
  if (!mine) return
  const keep = async (task: string, id: string, who: string) => { await changeSetup(eventId, s => ({ ...s, tasks: { ...s.tasks, [task]: id }, doers: { ...s.doers, [task]: who } })) }
  const r = await liveNow(c).then(now => runJob(req, c, state, state.launch!.jobs.find(j => j.key === key)!, now, keep)).catch((e): Outcome => ({ state: 'failed', detail: plainError(e, 'EventPilot could not finish this point.') }))
  await changeSetup(eventId, s => { const j = s.launch?.jobs.find(x => x.key === key); if (!j || j.at !== stamp) return null; Object.assign(j, { state: r.state, detail: r.detail, at: new Date().toISOString() }, r.block ? { block: r.block } : {}, r.fix ? { fix: r.fix } : {}); return s })
}

/** Ends a setup that never went live, for example for the wrong event. Only what the setup itself registered is taken back; the website is not touched. */
export async function cancelSetup(req: NextRequest, c: Ctx): Promise<Refusal | { cancelled: true }> {
  const eventId = c.event.id, fresh = (await websitesInSetup()).has(eventId), at = await loadSetup(eventId)
  if (!at && !fresh) return no('There is no setup to stop any more. Reload the page.')
  if (at?.state.prior && !at.state.launch) {      // going through the steps again was a try: the last finished run is the result again
    if (!(await logWebsiteAudit(req, { eventId, action: 'website_setup_cancelled', targetType: 'website', targetId: eventId, note: 'the second run only' }))) return no('This could not be written to the activity log, so nothing was changed.', 500)
    await changeSetup(eventId, s => { if (!s.prior || s.launch) return null; const { prior, ...rest } = s; return { ...rest, ...prior } }); return { cancelled: true }
  }
  if (at?.state.launch) return no('This setup already went live. To stop looking after this website, retire it under All websites.')
  if (!(await logWebsiteAudit(req, { eventId, action: 'website_setup_cancelled', targetType: 'website', targetId: eventId, before: (await liveDetails([eventId])).get(eventId) ?? null }))) return no('This could not be written to the activity log, so nothing was changed.', 500)
  const again = no('The setup could not be ended completely. Press it again.', 500)
  if (fresh) {
    const gone = [
      await supabaseAdmin.from('website_versions').update({ status: 'superseded' }).eq('event_id', eventId).eq('kind', DETAILS_KIND).eq('status', 'published'),
      await supabaseAdmin.from('event_sites').delete().eq('event_id', eventId),
      await supabaseAdmin.from('website_admin_approvers').delete().eq('event_id', eventId), await supabaseAdmin.from('website_admin_recipients').delete().eq('event_id', eventId),
      await supabaseAdmin.from('website_content_state').delete().eq('event_id', eventId).in('path', ['__forms__', '__seo_audit__']),
    ]
    if (gone.some(g => g.error)) return again
  }
  // The mark goes last: as long as it is there, the setup is on the list and can be stopped again.
  if (!(await dropSetup(eventId))) return again
  return fresh && !(await leaveSetup(eventId)) ? again : { cancelled: true }
}
