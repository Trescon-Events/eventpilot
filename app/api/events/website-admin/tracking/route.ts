import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { websiteRole, canApprove } from '@/app/lib/website-admin/access'
import { logWebsiteAudit } from '@/app/lib/website-admin/audit'
import { recordVersion, markPublished, listVersions, restoreSnapshot } from '@/app/lib/website-admin/versions'
import { EMPTY_REGISTER, compare, scanTracking, validateRegister } from '@/app/lib/website-admin/tracking'
import { TRACKING_KIND, asRegister, liveRegister } from '@/app/lib/website-admin/tracking-register'
import { homeUrl, scopeOf } from '@/app/lib/website-admin/scope'

/* Tracking manager: the APPROVED REGISTER of tracking tags for a site (which tag types and IDs may run, under which cookie category) and a read-only scan of what the site loads.
   GET  ?event_id=X                          -> live register, pending change, versions, role flags.
   POST {event_id, action:'scan'}            -> what the live site's Tag Manager container runs now + how each item compares with the register.
   POST {event_id, action:'submit', register, note}   -> saved as a PENDING change. Tracking always needs an approver (marketing never publishes tracking directly).
   POST {event_id, action:'publish'|'reject'|'restore', version_id}
   "Publishing" here makes a version THE approved register (database only; the site is not touched). The daily check compares the site against it and alerts on anything unapproved. */
const KIND = TRACKING_KIND
const ID = /^[0-9a-f-]{36}$/i

export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  if (!ID.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const role = await websiteRole(getSession(req), eventId)
  if (!role) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const [live, versions] = await Promise.all([liveRegister(eventId), listVersions(eventId, KIND, 20)])
  const pending = versions.find(v => v.status === 'pending') ?? null
  return NextResponse.json({ role, canApprove: canApprove(role), hasRegister: !!live, live: live?.register ?? EMPTY_REGISTER,
    pending: pending ? { id: pending.id, note: pending.note, created_at: pending.created_at, register: asRegister(pending.snapshot) } : null,
    versions: versions.map(v => ({ id: v.id, status: v.status, note: v.note, created_at: v.created_at, published_at: v.published_at, restored_from: v.restored_from })) })
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null) as { event_id?: string; action?: string; register?: unknown; note?: string; version_id?: string } | null
  const eventId = body?.event_id ?? ''
  if (!ID.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const session = getSession(req)
  const role = await websiteRole(session, eventId)
  if (!role) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const sid = session?.sid ?? null

  if (body?.action === 'scan') {
    const { data: site } = await supabaseAdmin.from('event_sites').select('live_url').eq('event_id', eventId).maybeSingle()
    const scope = scopeOf(site?.live_url as string | undefined)
    if (!scope) return NextResponse.json({ error: 'This event has no registered website.' }, { status: 404 })
    const scan = await scanTracking(homeUrl(scope))
    const live = await liveRegister(eventId)
    return NextResponse.json({ scan, hasRegister: !!live, verdicts: compare(live?.register ?? null, scan) })
  }

  if (body?.action === 'submit') {
    const checked = validateRegister(body.register)
    if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 })
    const before = (await liveRegister(eventId))?.register ?? EMPTY_REGISTER
    if (JSON.stringify(before) === JSON.stringify(checked.value)) return NextResponse.json({ error: 'Nothing has changed.' }, { status: 400 })
    const ver = await recordVersion({ eventId, kind: KIND, snapshot: checked.value, note: (body.note ?? '').slice(0, 300) || undefined, createdBy: sid, status: 'pending' })
    if (!ver) return NextResponse.json({ error: 'Could not save the change.' }, { status: 500 })
    await logWebsiteAudit(req, { eventId, action: 'tracking_submitted', targetType: 'website_version', targetId: ver.id, before, after: checked.value })
    return NextResponse.json({ ok: true, pending: true, message: 'Saved. An approver has to approve the tracking list before it counts.' })
  }

  if (!body?.version_id) return NextResponse.json({ error: 'version_id required' }, { status: 400 })
  if (body.action === 'publish') {
    if (!canApprove(role)) return NextResponse.json({ error: 'Only an approver can approve tracking.' }, { status: 403 })
    const { data: v } = await supabaseAdmin.from('website_versions').select('id, snapshot, status').eq('id', body.version_id).eq('event_id', eventId).eq('kind', KIND).maybeSingle()
    if (!v || v.status !== 'pending') return NextResponse.json({ error: 'That change is no longer pending.' }, { status: 409 })
    const checked = validateRegister(v.snapshot)
    if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 })
    const before = (await liveRegister(eventId))?.register ?? EMPTY_REGISTER
    if (!(await logWebsiteAudit(req, { eventId, action: 'tracking_publish_started', targetType: 'website_version', targetId: v.id as string, before, after: checked.value }))) return NextResponse.json({ error: 'Could not record the audit entry, so nothing was changed.' }, { status: 500 })
    if (!(await markPublished(v.id as string, sid))) return NextResponse.json({ error: 'Could not approve.' }, { status: 500 })
    await logWebsiteAudit(req, { eventId, action: 'tracking_published', targetType: 'website_version', targetId: v.id as string })
    return NextResponse.json({ ok: true, message: 'Approved. This is now the list the daily check compares the site against.' })
  }
  if (body.action === 'reject') {
    if (!canApprove(role)) return NextResponse.json({ error: 'Only an approver can reject a change.' }, { status: 403 })
    await supabaseAdmin.from('website_versions').update({ status: 'rejected', approved_by: sid }).eq('id', body.version_id).eq('event_id', eventId).eq('kind', KIND).eq('status', 'pending')
    await logWebsiteAudit(req, { eventId, action: 'tracking_rejected', targetType: 'website_version', targetId: body.version_id })
    return NextResponse.json({ ok: true })
  }
  if (body.action === 'restore') {
    const { data: old } = await supabaseAdmin.from('website_versions').select('id').eq('id', body.version_id).eq('event_id', eventId).eq('kind', KIND).maybeSingle()
    if (!old) return NextResponse.json({ error: 'Version not found.' }, { status: 404 })
    const ver = await restoreSnapshot(body.version_id, sid)
    if (!ver) return NextResponse.json({ error: 'Could not create the restore.' }, { status: 500 })
    await logWebsiteAudit(req, { eventId, action: 'tracking_restore_requested', targetType: 'website_version', targetId: ver.id, note: `from ${body.version_id}` })
    return NextResponse.json({ ok: true, pending: true, message: 'Restore saved as a pending change. An approver approves it.' })
  }
  return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
}
