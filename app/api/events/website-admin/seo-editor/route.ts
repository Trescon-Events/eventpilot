import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { websiteRole, canApprove, type WebsiteRole } from '@/app/lib/website-admin/access'
import { logWebsiteAudit } from '@/app/lib/website-admin/audit'
import { liveVersion, markPublished, listVersions } from '@/app/lib/website-admin/versions'
import { sameJson } from '@/app/lib/website-admin/same-json'
import { isStale } from '@/app/lib/website-admin/seo-merge'
import { approverNames, inTheWay, NOT_APPROVER, saveSetting, staffName as nameOf, waitingChange, type Stop } from '@/app/lib/website-admin/direct'
import { checkSeo } from '@/app/lib/website-admin/seo-check'
import { codeHas, handOver } from '@/app/lib/website-admin/own-site'
import { shortList } from '@/app/lib/website-admin/setting-changes'
import { EMPTY_OVERRIDES, needsApproval, policyRedirects, validateOverrides, type SeoOverrides } from '@/app/lib/website-admin/seo-overrides'
import { githubAppConfigured } from '@/app/lib/website-admin/github-app'
import { siteProfile } from '@/app/lib/website-admin/profiles'
import { siteByAnchor } from '@/app/lib/website-admin/sites'
import { eventFactsFor, sharedPages, SEO_KIND } from '@/app/lib/website-admin/site-setup-store'

/* SEO editor: titles/descriptions, redirects, Organization data.
   GET  ?event_id=X                         -> the live settings, the pending change (if any) and recent versions of kind 'seo'.
   POST {event_id, action:'submit', base, settings, note, live?}   -> base = the liveId the form was opened with; refused when something else went live since, so nobody's change is lost. live:true puts everything live at once: approvers and admins only, decided here.
                                                       Without it, text-only changes publish straight away and anything else waits for an approver. Redirects of policy pages are for administrators only.
   POST {event_id, action:'preview', base, settings | version_id} -> saves nothing: what this would change (or putting an earlier version back), what could not be checked, and whether it goes live at once. Refused for the same reasons as saving.
   POST {event_id, action:'publish', version_id}      -> approver/admin publishes a pending version (also used for a restored version).
   POST {event_id, action:'reject', version_id} | {event_id, action:'restore', base, version_id, live?}
   Publishing = audit entry FIRST (strict), then commit website-admin-overrides.json to that website's own repo main as the GitHub app (own-site.ts: never over an edit made there by hand); the next build applies it to the site.
   A website on a shared domain (worldaishow.com) needs no repo: its router reads the published version from /api/public/site-setup every few minutes and puts it into the pages. */

const KIND = SEO_KIND
const UNREAD = 'The list of websites could not be read, so nothing was changed. Try again in a minute.'
const asOverrides = (x: unknown): SeoOverrides => (x && typeof x === 'object' ? { ...EMPTY_OVERRIDES, ...(x as object) } as SeoOverrides : EMPTY_OVERRIDES)

async function live(eventId: string): Promise<{ id: string | null; settings: SeoOverrides; publishedAt: string | null; by: string | null }> {
  const v = await liveVersion(eventId, KIND)
  return v ? { id: v.id, settings: asOverrides(v.snapshot), publishedAt: v.publishedAt, by: v.by } : { id: null, settings: EMPTY_OVERRIDES, publishedAt: null, by: null }
}
const stopped = ({ error, status, ...more }: Stop) => NextResponse.json({ error, ...more }, { status })
/** Where the address of a policy leads decides which policy visitors read: that stays with the administrators. */
const policyStop = (role: WebsiteRole, before: SeoOverrides, after: SeoOverrides): Stop | null => { const p = role === 'admin' ? [] : policyRedirects(before, after); return p.length ? { error: `Nothing was saved. ${p.join(', ')} ${p.length === 1 ? 'belongs' : 'belong'} to the policies, and only an administrator decides where ${p.length === 1 ? 'it leads' : 'they lead'}.`, status: 403 } : null }
const NOT_READ = 'The SEO settings could not be read, so nothing was changed. Try again in a minute.'

export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  if (!/^[0-9a-f-]{36}$/i.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const role = await websiteRole(getSession(req), eventId)
  if (!role) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  try {
  const shared = !!(await sharedPages((await siteByAnchor(eventId))?.siteUrl))
  const [l, versions, profile, event, pending, approvers] = await Promise.all([live(eventId), listVersions(eventId, KIND, 20), siteProfile(eventId), shared ? eventFactsFor(eventId) : null, waitingChange(eventId, KIND), approverNames(eventId)])
  return NextResponse.json({ role, canApprove: canApprove(role), approvers, publishReady: shared || (githubAppConfigured() && !!profile?.repo), shared: shared ? { event, seriesHome: !!profile?.seriesHome } : null, live: l.settings, liveId: l.id, pending: pending ? { id: pending.id, by: pending.by, note: pending.note, created_at: pending.created_at, changes: (await checkSeo(eventId, l.settings, asOverrides(pending.snapshot), { links: false })).changes } : null,
    versions: versions.map(v => ({ id: v.id, status: v.status, note: v.note, created_at: v.created_at, published_at: v.published_at, restored_from: v.restored_from })) })
  } catch { return NextResponse.json({ error: NOT_READ }, { status: 503 }) }
}

const HANDED = 'Handed over to the website. It appears with its next build, usually in 2 to 3 minutes.'
/** Puts one waiting version live. ready = it was saved a moment ago and everything about it is checked already. */
async function publish(req: NextRequest, o: { eventId: string; id: string; role: WebsiteRole; sid: string | null; via: string; ready?: boolean }): Promise<Stop | { message: string }> {
  const { eventId, id, sid } = o, log = (action: string, more: object = {}) => logWebsiteAudit(req, { eventId, action, targetType: 'website_version', targetId: id, ...more })
  const { data: v } = await supabaseAdmin.from('website_versions').select('id, snapshot, status, kind, created_at').eq('id', id).eq('event_id', eventId).eq('kind', KIND).maybeSingle()
  if (!v || v.status !== 'pending') return { error: 'That change is no longer pending.', status: 409 }
  const now = await live(eventId)
  if (isStale(v.created_at as string, now.publishedAt)) return { error: `The SEO settings were changed${(n => (n ? ` by ${n}` : ''))(await nameOf(now.by))} after this change was made, and publishing it would undo that. Reject it, then make the change again.`, status: 409 }
  const policy = policyStop(o.role, now.settings, asOverrides(v.snapshot)); if (policy) return policy
  const mine = await sharedPages((await siteByAnchor(eventId))?.siteUrl)
  if (mine === 'unknown') return { error: UNREAD, status: 503 }
  const checked = validateOverrides(v.snapshot, mine ?? undefined)
  if (!checked.ok) return { error: checked.error, status: 400 }
  const repo = mine ? null : (await siteProfile(eventId))?.repo
  if (!mine && !githubAppConfigured()) return { error: 'Publishing to the website is not switched on yet (GitHub connection not set on the server), so nothing was changed.', status: 503 }
  if (!mine && !repo) return { error: 'Publishing is not set up for this website, so nothing was changed.', status: 503 }
  let notes: string[] = []
  // The website already has it when an earlier attempt got through: then it only has to be recorded, whatever its links do today.
  if (!o.ready && !(repo && await codeHas(repo, checked.value))) { const c = await checkSeo(eventId, now.settings, checked.value); if (c.stop) return { ...c.stop, error: c.stop.error.replace('Nothing was saved.', 'Nothing was changed.') }; notes = c.notes }
  if (!(await log('seo_publish_started', { before: now.settings, after: checked.value, note: o.via }))) return { error: 'This could not be written to the activity log, so nothing was changed.', status: 500 }
  let note = 'shared domain'
  if (repo) {
    const r = await handOver(repo, now.settings, checked.value, `Website Admin: SEO settings (${o.via})`)
    if (r.state !== 'done') await log('seo_publish_failed', { note: r.state })
    if (r.state === 'edited') return { status: 409, error: `Nothing was changed. Somebody edited the settings file of this website in GitHub, outside EventPilot${r.what.length ? `: ${shortList(r.what, 4).join('; ')}` : ''}. Going on would undo that edit. Ask an administrator to take the edit back in GitHub and make the same change here. Then try again.` }
    if (r.state === 'failed') return { status: 502, error: 'GitHub did not take the change, so the website stays as it is. Try again in a minute.' }
    if (r.state === 'unknown') return { status: 502, keep: true, error: 'GitHub did not answer, so it is not known whether the website has this change. It is kept as waiting, at the top of SEO. In a minute, an approver can put it live once more, which finds out.' }
    note = r.commit ? `commit ${r.commit.slice(0, 7)}` : 'the website had it already'
  }
  if (!(await markPublished(id, sid)) && !(repo && await markPublished(id, sid))) return repo ? { status: 500, keep: true, error: 'The website has the change, but EventPilot could not record it. It is kept as waiting, at the top of SEO. An approver can put it live once more, which records it.' } : { status: 502, error: 'This could not be put live. Nothing was changed.' }
  await log('seo_published', { note })
  return { message: [repo ? HANDED : 'Live. The website shows it within about 10 minutes.', ...notes].join(' ') }
}

type Wish = { eventId: string; role: WebsiteRole; sid: string | null; live: boolean; base: unknown; settings: unknown; note?: string; restoredFrom?: string }
/** Everything that is looked at before a save, in the same way for the preview. */
async function look(o: Wish): Promise<Stop | { value: SeoOverrides; changes: string[]; notes: string[]; text: boolean }> {
  const mine = await sharedPages((await siteByAnchor(o.eventId))?.siteUrl)
  if (mine === 'unknown') return { error: UNREAD, status: 503 }
  const checked = validateOverrides(o.settings, mine ?? undefined)
  if (!checked.ok) return { error: checked.error, status: 400 }
  // One settings file holds SEO, links and banners: a change that waits is decided first, otherwise one of the two would silently undo the other.
  const stop = await inTheWay(o.eventId, KIND, o.base, o.sid); if (stop) return stop
  const before = (await live(o.eventId)).settings
  if (sameJson(before, checked.value)) return { error: 'Nothing has changed.', status: 400 }
  const policy = policyStop(o.role, before, checked.value); if (policy) return policy
  const c = await checkSeo(o.eventId, before, checked.value); if (c.stop) return c.stop
  return { value: checked.value, changes: c.changes, notes: c.notes, text: !o.restoredFrom && !needsApproval(before, checked.value) }
}
/** One way for a save and for restoring an earlier version. */
async function save(req: NextRequest, o: Wish) {
  if (o.live && !canApprove(o.role)) return stopped(NOT_APPROVER)
  const c = await look(o); if ('error' in c) return stopped(c)
  const r = await saveSetting(req, { eventId: o.eventId, kind: KIND, action: 'seo', sid: o.sid, role: o.role, live: o.live || c.text, free: c.text, base: o.base, next: c.value, empty: EMPTY_OVERRIDES, note: o.note, restoredFrom: o.restoredFrom,
    publish: id => publish(req, { eventId: o.eventId, id, role: o.role, sid: o.sid, via: o.live ? 'put live by an approver' : 'text-only change by an editor', ready: true }) })
  if ('error' in r) return stopped(r)
  return NextResponse.json({ ok: true, pending: !r.live, message: [r.live ? r.message : 'Sent. An approver decides about it under SEO. EventPilot does not message them, so tell them if it is urgent.', ...c.notes].join(' ') })
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null) as { event_id?: string; action?: string; base?: unknown; settings?: unknown; note?: string; version_id?: string; live?: unknown } | null
  const eventId = body?.event_id ?? ''
  if (!/^[0-9a-f-]{36}$/i.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const session = getSession(req)
  const role = await websiteRole(session, eventId)
  if (!role) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const sid = session?.sid ?? null, wish = { eventId, role, sid, live: body?.live === true, base: body?.base }
  const answer = async (o: Wish) => { const c = await look(o); return 'error' in c ? stopped(c) : NextResponse.json({ changes: c.changes, notes: c.notes, direct: canApprove(role) || c.text }) }
  try {
  if (body?.action === 'submit') return await save(req, { ...wish, settings: body.settings, note: body.note })
  if (body?.action === 'preview' && !body.version_id) return await answer({ ...wish, settings: body.settings })

  if (!body?.version_id) return NextResponse.json({ error: 'version_id required' }, { status: 400 })
  if (body.action === 'publish') {
    if (!canApprove(role)) return NextResponse.json({ error: 'Only an approver can publish this change.' }, { status: 403 })
    const r = await publish(req, { eventId, id: body.version_id, role, sid, via: 'approved' }); return 'error' in r ? stopped(r) : NextResponse.json({ ok: true, message: r.message })
  }
  if (body.action === 'reject') {
    if (!canApprove(role)) return NextResponse.json({ error: 'Only an approver can reject a change.' }, { status: 403 })
    const { data: v, error } = await supabaseAdmin.from('website_versions').select('id, snapshot').eq('id', body.version_id).eq('event_id', eventId).eq('kind', KIND).eq('status', 'pending').maybeSingle()
    if (error) return NextResponse.json({ error: NOT_READ }, { status: 503 })
    if (!v) return NextResponse.json({ error: 'That change is no longer pending.' }, { status: 409 })
    // An attempt to put it live may have reached the website although EventPilot got an error. Rejecting it then would hide a change that visitors see.
    const shared = await sharedPages((await siteByAnchor(eventId))?.siteUrl), repo = shared ? null : (await siteProfile(eventId))?.repo
    if (shared === 'unknown') return NextResponse.json({ error: UNREAD }, { status: 503 })
    if (repo && githubAppConfigured() && !sameJson((await live(eventId)).settings, asOverrides(v.snapshot))) {
      const has = await codeHas(repo, v.snapshot)
      if (has === null) return NextResponse.json({ error: 'GitHub did not answer, so it is not known whether the website has this change already. Nothing was rejected. Try again in a minute.' }, { status: 503 })
      if (has) {
        if (!(await markPublished(v.id as string, sid))) return NextResponse.json({ error: 'The website already has this change, but EventPilot could not record it. Try again in a minute.' }, { status: 500 })
        await logWebsiteAudit(req, { eventId, action: 'seo_published', targetType: 'website_version', targetId: v.id as string, note: 'found on the website when somebody wanted to reject it' })
        return NextResponse.json({ ok: true, message: 'Not rejected: the website already has this change, so it is now recorded as live. To take it back, restore the version before it.' })
      }
    }
    const { error: failed } = await supabaseAdmin.from('website_versions').update({ status: 'rejected', approved_by: sid }).eq('id', v.id).eq('status', 'pending')
    if (failed) return NextResponse.json({ error: 'The change could not be rejected. Try again.' }, { status: 500 })
    await logWebsiteAudit(req, { eventId, action: 'seo_rejected', targetType: 'website_version', targetId: v.id as string })
    return NextResponse.json({ ok: true })
  }
  if (body.action === 'restore' || body.action === 'preview') {
    const { data: old } = await supabaseAdmin.from('website_versions').select('id, snapshot, created_at').eq('id', body.version_id).eq('event_id', eventId).eq('kind', KIND).maybeSingle()
    if (!old) return NextResponse.json({ error: 'Version not found.' }, { status: 404 })
    const o = { ...wish, settings: asOverrides(old.snapshot), note: `Restored version from ${String(old.created_at).slice(0, 16).replace('T', ' ')}`, restoredFrom: old.id as string }
    return body.action === 'restore' ? await save(req, o) : await answer(o)
  }
  return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
  } catch (e) { console.error('[seo-editor]', e instanceof Error ? e.message : e); return NextResponse.json({ error: NOT_READ }, { status: 503 }) }
}
