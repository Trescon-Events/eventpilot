import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { websiteRole, canApprove } from '@/app/lib/website-admin/access'
import { logWebsiteAudit } from '@/app/lib/website-admin/audit'
import { approverNames, putLive, saveSetting, waitingChange, type Stop } from '@/app/lib/website-admin/direct'
import { trackingChanges } from '@/app/lib/website-admin/setting-changes'
import { listVersions } from '@/app/lib/website-admin/versions'
import { setupTools } from '@/app/lib/website-admin/setup-store'
import { EMPTY_REGISTER, compare, scanTracking, scanWebsite, validateRegister } from '@/app/lib/website-admin/tracking'
import { TRACKING_KIND, asRegister, liveRegister } from '@/app/lib/website-admin/tracking-register'
import { homeUrl, scopeOf } from '@/app/lib/website-admin/scope'

/* Tracking manager: the APPROVED REGISTER of tracking tags for a site (which tag types and IDs may run, under which cookie category) and a read-only scan of what the site loads.
   GET  ?event_id=X                          -> live register, pending change, versions, role flags.
   POST {event_id, action:'scan'}            -> what the live site's Tag Manager container runs now + how each item compares with the register.
   POST {event_id, action:'submit', base, register, note, live?}   -> base = the liveId the form was opened with. live:true puts it live at once: approvers and admins only, decided here. Otherwise it waits for an approver.
   POST {event_id, action:'restore', base, version_id, live?}      -> the same with an earlier version; action:'compare' says what it would change.
   POST {event_id, action:'publish'|'reject', version_id}          -> an approver decides about a waiting change.
   "Publishing" here makes a version THE approved register (database only; the site is not touched). The daily check compares the site against it and alerts on anything unapproved. */
const KIND = TRACKING_KIND
const ID = /^[0-9a-f-]{36}$/i

export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  if (!ID.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const role = await websiteRole(getSession(req), eventId)
  if (!role) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  try {
  const [live, versions, pending, approvers] = await Promise.all([liveRegister(eventId), listVersions(eventId, KIND, 20), waitingChange(eventId, KIND), approverNames(eventId)]), now = live?.register ?? EMPTY_REGISTER
  return NextResponse.json({ role, canApprove: canApprove(role), approvers, hasRegister: !!live, live: now, liveId: live?.id ?? null,
    pending: pending ? { id: pending.id, by: pending.by, note: pending.note, created_at: pending.created_at, changes: trackingChanges(now, asRegister(pending.snapshot)) } : null,
    versions: versions.map(v => ({ id: v.id, status: v.status, note: v.note, created_at: v.created_at, published_at: v.published_at, restored_from: v.restored_from })) })
  } catch { return NextResponse.json({ error: UNREAD }, { status: 503 }) }
}
const UNREAD = 'The tracking list could not be read, so nothing was changed. Try again in a minute.'
const stopped = ({ error, status, ...more }: Stop) => NextResponse.json({ error, ...more }, { status })

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null) as { event_id?: string; action?: string; register?: unknown; note?: string; version_id?: string; base?: unknown; live?: unknown } | null
  const eventId = body?.event_id ?? ''
  if (!ID.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const session = getSession(req)
  const role = await websiteRole(session, eventId)
  if (!role) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const sid = session?.sid ?? null, mine = { eventId, kind: KIND, action: 'tracking', sid }
  try {

  if (body?.action === 'scan') {
    const { data: site } = await supabaseAdmin.from('event_sites').select('live_url').eq('event_id', eventId).maybeSingle()
    const scope = scopeOf(site?.live_url as string | undefined)
    if (!scope) return NextResponse.json({ error: 'This event has no registered website.' }, { status: 404 })
    const scan = await ((await setupTools(eventId).catch(() => null)) ? scanWebsite : scanTracking)(homeUrl(scope))
    const live = await liveRegister(eventId)
    return NextResponse.json({ scan, hasRegister: !!live, verdicts: compare(live?.register ?? null, scan) })
  }

  if (body?.action === 'submit') {
    const checked = validateRegister(body.register)
    if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 })
    return saved(await saveSetting(req, { ...mine, role, live: body.live === true, base: body.base, next: checked.value, empty: EMPTY_REGISTER, note: body.note }))
  }

  if (!body?.version_id) return NextResponse.json({ error: 'version_id required' }, { status: 400 })
  if (body.action === 'publish') {
    if (!canApprove(role)) return NextResponse.json({ error: 'Only an approver can approve tracking.' }, { status: 403 })
    const { data: v } = await supabaseAdmin.from('website_versions').select('id, snapshot, status, created_at').eq('id', body.version_id).eq('event_id', eventId).eq('kind', KIND).maybeSingle()
    if (!v || v.status !== 'pending') return NextResponse.json({ error: 'That change is no longer pending.' }, { status: 409 })
    const checked = validateRegister(v.snapshot)
    if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 })
    const stop = await putLive(req, { ...mine, id: v.id as string, createdAt: v.created_at as string, next: checked.value, via: 'approved' })
    return stop ? stopped(stop) : NextResponse.json({ ok: true, message: LIVE })
  }
  if (body.action === 'reject') {
    if (!canApprove(role)) return NextResponse.json({ error: 'Only an approver can reject a change.' }, { status: 403 })
    await supabaseAdmin.from('website_versions').update({ status: 'rejected', approved_by: sid }).eq('id', body.version_id).eq('event_id', eventId).eq('kind', KIND).eq('status', 'pending')
    await logWebsiteAudit(req, { eventId, action: 'tracking_rejected', targetType: 'website_version', targetId: body.version_id })
    return NextResponse.json({ ok: true })
  }
  if (body.action === 'restore' || body.action === 'compare') {
    const { data: old } = await supabaseAdmin.from('website_versions').select('id, snapshot, created_at').eq('id', body.version_id).eq('event_id', eventId).eq('kind', KIND).maybeSingle()
    if (!old) return NextResponse.json({ error: 'Version not found.' }, { status: 404 })
    const checked = validateRegister(old.snapshot)
    if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 })
    if (body.action === 'compare') return NextResponse.json({ changes: trackingChanges((await liveRegister(eventId))?.register ?? EMPTY_REGISTER, checked.value) })
    return saved(await saveSetting(req, { ...mine, role, live: body.live === true, base: body.base, next: checked.value, empty: EMPTY_REGISTER, note: `Restored version from ${String(old.created_at).slice(0, 16).replace('T', ' ')}`, restoredFrom: old.id as string }))
  }
  return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
  } catch (e) { console.error('[website-tracking]', e instanceof Error ? e.message : e); return NextResponse.json({ error: UNREAD }, { status: 503 }) }
}
const LIVE = 'Live. The daily check now compares the website with this list.'
const saved = (r: Stop | { live: boolean }) => ('error' in r ? stopped(r) : NextResponse.json({ ok: true, pending: !r.live, message: r.live ? LIVE : 'Sent. An approver decides about it under Tracking. EventPilot does not message them, so tell them if it is urgent.' }))
