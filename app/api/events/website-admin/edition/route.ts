// event-dates: project-dates-ok — display and sort only: the edition picker labels each event with eventDays() (event days, else project dates); nothing acts on it
import { eventDays } from '@/app/lib/events/event-days'
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { websiteRole } from '@/app/lib/website-admin/access'
import { logWebsiteAudit } from '@/app/lib/website-admin/audit'
import { siteByAnchor } from '@/app/lib/website-admin/sites'

/* GET  ?event_id=<site anchor>  -> the site's current edition and the events it could point at.
   POST {event_id, current_event_id} -> platform admin only: point the site at another event workspace (rollover). Audited. Needs migration website_edition_migration.sql. */
const ID = /^[0-9a-f-]{36}$/i

export async function GET(req: NextRequest) {
  const anchor = req.nextUrl.searchParams.get('event_id') ?? ''
  if (!ID.test(anchor)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const role = await websiteRole(getSession(req), anchor)
  if (!role) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const site = await siteByAnchor(anchor)
  if (!site) return NextResponse.json({ error: 'No website registered.' }, { status: 404 })
  const { data: evs } = await supabaseAdmin.from('events').select('id, name, actual_start_date, actual_end_date, event_date, end_date').order('event_date', { ascending: false, nullsFirst: false }).limit(200)
  return NextResponse.json({ anchorId: anchor, currentEventId: site.currentEventId, canChange: role === 'admin', columnReady: site.columnReady, events: (evs ?? []).map(e => ({ id: e.id, name: e.name, date: eventDays(e).start })) })
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => null) as { event_id?: string; current_event_id?: string } | null
  const anchor = b?.event_id ?? '', next = b?.current_event_id ?? ''
  if (!ID.test(anchor) || !ID.test(next)) return NextResponse.json({ error: 'event_id and current_event_id required' }, { status: 400 })
  const session = getSession(req)
  if ((await websiteRole(session, anchor)) !== 'admin') return NextResponse.json({ error: 'Only a platform admin can change the current edition.' }, { status: 403 })
  const site = await siteByAnchor(anchor)
  if (!site) return NextResponse.json({ error: 'No website registered.' }, { status: 404 })
  if (!site.columnReady) return NextResponse.json({ error: 'The database change for editions has not been applied yet.' }, { status: 409 })
  if (site.currentEventId === next) return NextResponse.json({ error: 'That is already the current edition.' }, { status: 400 })
  const { data: ev } = await supabaseAdmin.from('events').select('id').eq('id', next).maybeSingle()
  if (!ev) return NextResponse.json({ error: 'That event does not exist.' }, { status: 404 })
  if (!(await logWebsiteAudit(req, { eventId: anchor, action: 'edition_changed', targetType: 'website', targetId: anchor, before: { current_event_id: site.currentEventId }, after: { current_event_id: next } }))) return NextResponse.json({ error: 'Could not record the audit entry, so nothing was changed.' }, { status: 500 })
  const { error } = await supabaseAdmin.from('event_sites').update({ current_event_id: next, updated_at: new Date().toISOString() }).eq('event_id', anchor)
  if (error) return NextResponse.json({ error: 'Could not save.' }, { status: 500 })
  return NextResponse.json({ ok: true })
}
