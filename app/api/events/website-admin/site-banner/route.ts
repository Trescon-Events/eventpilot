import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { canApprove, websiteRole } from '@/app/lib/website-admin/access'
import { logWebsiteAudit } from '@/app/lib/website-admin/audit'
import { asSwitch, hasSharedBanner } from '@/app/lib/website-admin/site-setup'
import { BANNER_KIND as KIND, liveBanner } from '@/app/lib/website-admin/site-setup-store'
import { siteByAnchor } from '@/app/lib/website-admin/sites'
import { markPublished, recordVersion } from '@/app/lib/website-admin/versions'

/* The shared cookie banner and tracking of one website: anyone with Website Admin access asks for it to be switched on or off, an approver approves. The router picks it up within a few minutes.
   GET ?event_id=X   ->  { available, on, pending }
   POST { event_id, action: 'submit', on } | { event_id, action: 'publish' | 'reject', version_id } */
const ID = /^[0-9a-f-]{36}$/i

async function pendingOf(eventId: string) {
  const { data } = await supabaseAdmin.from('website_versions').select('id, snapshot, created_by, created_at').eq('event_id', eventId).eq('kind', KIND).eq('status', 'pending').order('created_at', { ascending: false }).limit(1).maybeSingle()
  const s = asSwitch(data?.snapshot)
  return data && s ? { id: data.id as string, on: s.on, createdBy: data.created_by as string | null, createdAt: data.created_at as string } : null
}

export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  if (!ID.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const role = await websiteRole(getSession(req), eventId)
  if (!role) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const [site, live, pending] = await Promise.all([siteByAnchor(eventId), liveBanner(eventId), pendingOf(eventId)])
  return NextResponse.json({ role, canApprove: canApprove(role), available: hasSharedBanner(site?.siteUrl), on: live.on, pending })
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null) as { event_id?: string; action?: string; on?: unknown; version_id?: string } | null
  const eventId = body?.event_id ?? ''
  if (!ID.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const session = getSession(req), role = await websiteRole(session, eventId), sid = session?.sid ?? null
  if (!role) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  if (!hasSharedBanner((await siteByAnchor(eventId))?.siteUrl)) return NextResponse.json({ error: 'The shared banner is not available for this website.' }, { status: 400 })

  if (body?.action === 'submit') {
    if (typeof body.on !== 'boolean') return NextResponse.json({ error: 'Say whether the banner should be on or off.' }, { status: 400 })
    const [live, waiting] = await Promise.all([liveBanner(eventId), pendingOf(eventId)])
    if (waiting) return NextResponse.json({ error: 'A change is already waiting for approval.' }, { status: 409 })
    if (live.on === body.on) return NextResponse.json({ error: `The banner is already ${body.on ? 'on' : 'off'}.` }, { status: 400 })
    const ver = await recordVersion({ eventId, kind: KIND, snapshot: { on: body.on }, createdBy: sid, status: 'pending' })
    if (!ver) return NextResponse.json({ error: 'Could not save the change.' }, { status: 500 })
    await logWebsiteAudit(req, { eventId, action: 'site_banner_submitted', targetType: 'website_version', targetId: ver.id, before: live, after: { on: body.on } })
    return NextResponse.json({ ok: true, pending: true, message: 'Saved. An approver has to approve it before the website changes.' })
  }

  if (body?.action !== 'publish' && body?.action !== 'reject') return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
  if (!canApprove(role)) return NextResponse.json({ error: 'Only an approver can do this.' }, { status: 403 })
  if (!ID.test(body.version_id ?? '')) return NextResponse.json({ error: 'version_id required' }, { status: 400 })
  const { data: v } = await supabaseAdmin.from('website_versions').select('id, snapshot').eq('id', body.version_id as string).eq('event_id', eventId).eq('kind', KIND).eq('status', 'pending').maybeSingle()
  const next = asSwitch(v?.snapshot)
  if (!v || !next) return NextResponse.json({ error: 'That change is no longer pending.' }, { status: 409 })
  if (body.action === 'reject') {
    const { error } = await supabaseAdmin.from('website_versions').update({ status: 'rejected', approved_by: sid }).eq('id', v.id).eq('status', 'pending')
    if (error) return NextResponse.json({ error: 'Could not reject the change.' }, { status: 500 })
    await logWebsiteAudit(req, { eventId, action: 'site_banner_rejected', targetType: 'website_version', targetId: v.id as string })
    return NextResponse.json({ ok: true })
  }
  if (!(await logWebsiteAudit(req, { eventId, action: 'site_banner_publish_started', targetType: 'website_version', targetId: v.id as string, before: await liveBanner(eventId), after: next }))) return NextResponse.json({ error: 'Could not record the audit entry, so nothing was changed.' }, { status: 500 })
  if (!(await markPublished(v.id as string, sid))) return NextResponse.json({ error: 'Could not approve.' }, { status: 500 })
  await logWebsiteAudit(req, { eventId, action: 'site_banner_published', targetType: 'website_version', targetId: v.id as string })
  return NextResponse.json({ ok: true, message: `Approved. The website follows within about five minutes.` })
}
