import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { hasModuleAccess } from '@/app/lib/access/module-access'
import { websiteRole, canManageAccess, WEBSITE_MODULE_KEY } from '@/app/lib/website-admin/access'
import { handOver, removeApprover, websitesOf } from '@/app/lib/website-admin/access-store'
import { logWebsiteAudit } from '@/app/lib/website-admin/audit'

/* GET    /api/events/website-admin/approvers?event_id=X            — anyone with Website Admin access for this event
   POST   /api/events/website-admin/approvers?event_id=X  {staff_id} — admins and this site's approvers; makes that person an approver for THIS event/site
   POST   /api/events/website-admin/approvers?event_id=X  {hand_over_to: staff_id} — an approver passes their own role on EVERY website to one person, all or nothing
   DELETE /api/events/website-admin/approvers?event_id=X&staff_id=Y — admins and this site's approvers; never the last approver
   Approvers are per event (each site can have different people). Every change is audited. */

const EVENT_ID_RE = /^[0-9a-f-]{36}$/i

export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  if (!EVENT_ID_RE.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const session = getSession(req)
  if (!(await websiteRole(session, eventId))) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const { data, error } = await supabaseAdmin.from('website_admin_approvers')
    .select('id, staff_id, created_at, staff:staff_members!staff_id(name, email, department)').eq('event_id', eventId).order('created_at')
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  const own = !!session && (data ?? []).some(a => a.staff_id === session.sid)
  // keeps = after a handover this person can still open the websites, through a right of their own
  return NextResponse.json({ approvers: data ?? [], mine: own ? await websitesOf(session.sid).catch(() => null) : null, keeps: own ? session.adm ? 'all' : (await hasModuleAccess(session.sid, WEBSITE_MODULE_KEY, 'user')) ? 'look' : null : null })
}

export async function POST(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  if (!EVENT_ID_RE.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const session = getSession(req)
  if (!canManageAccess(await websiteRole(session, eventId))) return NextResponse.json({ error: 'Only an approver of this website or an administrator can change approvers.' }, { status: 403 })
  const body = await req.json().catch(() => null) as { staff_id?: string; hand_over_to?: string } | null
  if (body?.hand_over_to) {
    if (!session?.sid || !EVENT_ID_RE.test(body.hand_over_to)) return NextResponse.json({ error: 'Choose a person.' }, { status: 400 })
    const { data: to } = await supabaseAdmin.from('staff_members').select('name, access_enabled').eq('id', body.hand_over_to).maybeSingle()
    if (!to || to.access_enabled === false) return NextResponse.json({ error: 'That person has no EventPilot access.' }, { status: 400 })
    const r = await handOver(session.sid, body.hand_over_to)
    if ('error' in r) return NextResponse.json({ error: r.error }, { status: 409 })
    for (const id of r.websites) await logWebsiteAudit(req, { eventId: id, action: 'approver_handed_over', targetType: 'staff', targetId: body.hand_over_to, note: `to ${to.name}` })
    return NextResponse.json({ ok: true, message: `${to.name} now looks after ${r.websites.length === 1 ? 'this website' : `all ${r.websites.length} websites`} in your place.` })
  }
  if (!body?.staff_id || !EVENT_ID_RE.test(body.staff_id)) return NextResponse.json({ error: 'staff_id required' }, { status: 400 })
  const { data: person } = await supabaseAdmin.from('staff_members').select('id, name, email, access_enabled').eq('id', body.staff_id).maybeSingle()
  if (!person || person.access_enabled === false) return NextResponse.json({ error: 'That person has no EventPilot access.' }, { status: 400 })
  const { error } = await supabaseAdmin.from('website_admin_approvers').upsert({ event_id: eventId, staff_id: body.staff_id, added_by: session?.sid ?? null }, { onConflict: 'event_id,staff_id', ignoreDuplicates: true })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  await logWebsiteAudit(req, { eventId, action: 'approver_added', targetType: 'staff', targetId: body.staff_id, after: { name: person.name, email: person.email } })
  return NextResponse.json({ ok: true })
}

export async function DELETE(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  const staffId = req.nextUrl.searchParams.get('staff_id') ?? ''
  if (!EVENT_ID_RE.test(eventId) || !EVENT_ID_RE.test(staffId)) return NextResponse.json({ error: 'event_id and staff_id required' }, { status: 400 })
  if (!canManageAccess(await websiteRole(getSession(req), eventId))) return NextResponse.json({ error: 'Only an approver of this website or an administrator can change approvers.' }, { status: 403 })
  const { data: person } = await supabaseAdmin.from('staff_members').select('name, email').eq('id', staffId).maybeSingle()
  const r = await removeApprover(eventId, staffId)
  if ('error' in r) return NextResponse.json({ error: r.error }, { status: r.status })
  await logWebsiteAudit(req, { eventId, action: 'approver_removed', targetType: 'staff', targetId: staffId, before: person ?? null })
  return NextResponse.json({ ok: true })
}
