import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { canApprove, websiteRole } from '@/app/lib/website-admin/access'
import { logWebsiteAudit } from '@/app/lib/website-admin/audit'
import { asSwitch, hasSharedBanner } from '@/app/lib/website-admin/site-setup'
import { BANNER_KIND as KIND } from '@/app/lib/website-admin/site-setup-store'
import { siteByAnchor } from '@/app/lib/website-admin/sites'
import { approverNames, putLive, saveSetting, waitingChange, type Stop } from '@/app/lib/website-admin/direct'
import { liveVersion } from '@/app/lib/website-admin/versions'

/* The shared cookie banner and tracking of one website: approvers and admins switch it on or off themselves, an editor asks one of them (decided here, by role). The router picks it up within a few minutes.
   The switch is the only thing that can be changed: the wording of the banner and of the policies is not kept in EventPilot and stays with Madhu. A request that brings anything else is refused.
   GET ?event_id=X   ->  { available, on, pending }
   POST { event_id, action: 'submit', base, on, live? } | { event_id, action: 'publish' | 'reject', version_id } */
const ID = /^[0-9a-f-]{36}$/i

const FIELDS = ['event_id', 'action', 'base', 'on', 'live', 'version_id']
const UNREAD = 'The cookie banner setting could not be read, so nothing was changed. Try again in a minute.', LIVE = 'Done. The website follows within about five minutes.'
const stopped = ({ error, status, ...more }: Stop) => NextResponse.json({ error, ...more }, { status })

export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  if (!ID.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const role = await websiteRole(getSession(req), eventId)
  if (!role) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  try {
    const [site, live, w, approvers] = await Promise.all([siteByAnchor(eventId), liveVersion(eventId, KIND), waitingChange(eventId, KIND), approverNames(eventId)]), asked = asSwitch(w?.snapshot)
    return NextResponse.json({ role, canApprove: canApprove(role), approvers, available: hasSharedBanner(site?.siteUrl), on: asSwitch(live?.snapshot)?.on ?? false, liveId: live?.id ?? null, pending: w && asked ? { id: w.id, on: asked.on, by: w.by, createdAt: w.created_at } : null })
  } catch { return NextResponse.json({ error: UNREAD }, { status: 503 }) }
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null) as { event_id?: string; action?: string; on?: unknown; version_id?: string; base?: unknown; live?: unknown } | null
  const eventId = body?.event_id ?? ''
  if (!ID.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const session = getSession(req), role = await websiteRole(session, eventId), sid = session?.sid ?? null
  if (!role) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  if (Object.keys(body ?? {}).some(k => !FIELDS.includes(k))) return NextResponse.json({ error: 'Only on or off can be changed here. The wording of the cookie banner and the policies is not changed in EventPilot.' }, { status: 400 })
  if (!hasSharedBanner((await siteByAnchor(eventId))?.siteUrl)) return NextResponse.json({ error: 'The shared banner is not available for this website.' }, { status: 400 })

  const mine = { eventId, kind: KIND, action: 'site_banner', sid }
  try {
  if (body?.action === 'submit') {
    if (typeof body.on !== 'boolean') return NextResponse.json({ error: 'Say whether the banner should be on or off.' }, { status: 400 })
    const r = await saveSetting(req, { ...mine, role, live: body.live === true, base: body.base, next: { on: body.on }, empty: { on: false } })
    if ('error' in r) return stopped(r)
    return NextResponse.json({ ok: true, pending: !r.live, message: r.live ? LIVE : 'Sent. An approver decides about it on this page. EventPilot does not message them, so tell them if it is urgent.' })
  }

  if (body?.action !== 'publish' && body?.action !== 'reject') return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
  if (!canApprove(role)) return NextResponse.json({ error: 'Only an approver can do this.' }, { status: 403 })
  if (!ID.test(body.version_id ?? '')) return NextResponse.json({ error: 'version_id required' }, { status: 400 })
  const { data: v } = await supabaseAdmin.from('website_versions').select('id, snapshot, created_at').eq('id', body.version_id as string).eq('event_id', eventId).eq('kind', KIND).eq('status', 'pending').maybeSingle()
  const next = asSwitch(v?.snapshot)
  if (!v || !next) return NextResponse.json({ error: 'That change is no longer pending.' }, { status: 409 })
  if (body.action === 'reject') {
    const { error } = await supabaseAdmin.from('website_versions').update({ status: 'rejected', approved_by: sid }).eq('id', v.id).eq('status', 'pending')
    if (error) return NextResponse.json({ error: 'Could not reject the change.' }, { status: 500 })
    await logWebsiteAudit(req, { eventId, action: 'site_banner_rejected', targetType: 'website_version', targetId: v.id as string })
    return NextResponse.json({ ok: true })
  }
  const stop = await putLive(req, { ...mine, id: v.id as string, createdAt: v.created_at as string, next, via: 'approved' })
  return stop ? stopped(stop) : NextResponse.json({ ok: true, message: LIVE })
  } catch (e) { console.error('[site-banner]', e instanceof Error ? e.message : e); return NextResponse.json({ error: UNREAD }, { status: 503 }) }
}
