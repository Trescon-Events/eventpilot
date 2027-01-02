import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { websiteRole, canManageAccess } from '@/app/lib/website-admin/access'
import { logWebsiteAudit } from '@/app/lib/website-admin/audit'

/* GET    /api/events/website-admin/recipients?event_id=X            — anyone with Website Admin access for this event
   POST   /api/events/website-admin/recipients?event_id=X  {staff_id} — admins and this site's approvers; makes that person a recipient of website problem alerts for THIS event/site
   DELETE /api/events/website-admin/recipients?event_id=X&staff_id=Y — admins and this site's approvers
   Recipients are per event (each site can have different people); they are told about website problems, they do not necessarily approve publishing. Every change is audited. */

const EVENT_ID_RE = /^[0-9a-f-]{36}$/i

export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  if (!EVENT_ID_RE.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  if (!(await websiteRole(getSession(req), eventId))) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const { data, error } = await supabaseAdmin.from('website_admin_recipients')
    .select('id, staff_id, created_at, staff:staff_members!staff_id(name, email, department)').eq('event_id', eventId).order('created_at')
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ recipients: data ?? [] })
}

export async function POST(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  if (!EVENT_ID_RE.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const session = getSession(req)
  if (!canManageAccess(await websiteRole(session, eventId))) return NextResponse.json({ error: 'Only an approver of this website or an administrator can change who is told.' }, { status: 403 })
  const body = await req.json().catch(() => null) as { staff_id?: string } | null
  if (!body?.staff_id || !EVENT_ID_RE.test(body.staff_id)) return NextResponse.json({ error: 'staff_id required' }, { status: 400 })
  const { data: person } = await supabaseAdmin.from('staff_members').select('id, name, email, access_enabled').eq('id', body.staff_id).maybeSingle()
  if (!person || person.access_enabled === false) return NextResponse.json({ error: 'That person has no EventPilot access.' }, { status: 400 })
  const { error } = await supabaseAdmin.from('website_admin_recipients').upsert({ event_id: eventId, staff_id: body.staff_id, added_by: session?.sid ?? null }, { onConflict: 'event_id,staff_id', ignoreDuplicates: true })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  await logWebsiteAudit(req, { eventId, action: 'recipient_added', targetType: 'staff', targetId: body.staff_id, after: { name: person.name, email: person.email } })
  return NextResponse.json({ ok: true })
}

export async function DELETE(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  const staffId = req.nextUrl.searchParams.get('staff_id') ?? ''
  if (!EVENT_ID_RE.test(eventId) || !EVENT_ID_RE.test(staffId)) return NextResponse.json({ error: 'event_id and staff_id required' }, { status: 400 })
  if (!canManageAccess(await websiteRole(getSession(req), eventId))) return NextResponse.json({ error: 'Only an approver of this website or an administrator can change who is told.' }, { status: 403 })
  const { data: person } = await supabaseAdmin.from('staff_members').select('name, email').eq('id', staffId).maybeSingle()
  const { error } = await supabaseAdmin.from('website_admin_recipients').delete().eq('event_id', eventId).eq('staff_id', staffId)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  await logWebsiteAudit(req, { eventId, action: 'recipient_removed', targetType: 'staff', targetId: staffId, before: person ?? null })
  return NextResponse.json({ ok: true })
}
