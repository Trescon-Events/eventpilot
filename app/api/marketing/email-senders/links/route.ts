// event-dates: project-dates-ok — display and ordering only: the raw columns are selected solely so eventDays() can pick the real event days (actual dates first); nothing here acts on them
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { eventDays } from '@/app/lib/events/event-days'
import { writeAudit } from '@/app/lib/email-senders/audit'

const ROLES = ['closely', 'hubspot_bulk', 'transactional']
const admin = (req: NextRequest) => { const s = getSession(req); return s && s.adm && !s.vt ? s : null }

/* GET -> every active sender link (with event and sender names) plus the events that can be assigned. Admin-only. */
export async function GET(req: NextRequest) {
  if (!admin(req)) return NextResponse.json({ error: 'Admins only.' }, { status: 403 })
  const { data: links, error } = await supabaseAdmin.from('email_sender_links').select('*').eq('status', 'active').order('created_at', { ascending: false })
  if (error) return NextResponse.json({ error: 'Could not load links.' }, { status: 500 })
  const linkedIds = [...new Set((links ?? []).map(l => l.event_id))]
  const cols = 'id, name, status, actual_start_date, actual_end_date, event_date, end_date'
  const { data: open } = await supabaseAdmin.from('events').select(cols).in('status', ['planning', 'active', 'on_hold'])
  const { data: linked } = linkedIds.length ? await supabaseAdmin.from('events').select(cols).in('id', linkedIds) : { data: [] }
  // Real event days (actual dates), never the Staff Portal project dates; only used for display and ordering.
  const events = [...new Map([...(open ?? []), ...(linked ?? [])].map(e => [e.id, e])).values()]
    .map(e => ({ id: e.id, name: e.name, status: e.status, start: eventDays(e).start }))
    .sort((a, b) => (a.start ?? '9999').localeCompare(b.start ?? '9999'))
  return NextResponse.json({ links: links ?? [], events })
}

/* POST { event_id, domain_id | mailbox_id, role, reason } -> link a sender to an event. A reason is required and logged. */
export async function POST(req: NextRequest) {
  const session = admin(req)
  if (!session) return NextResponse.json({ error: 'Admins only.' }, { status: 403 })
  const b = await req.json().catch(() => ({}))
  const reason = typeof b.reason === 'string' ? b.reason.trim() : ''
  if (!b.event_id || !ROLES.includes(b.role) || (!!b.domain_id === !!b.mailbox_id)) return NextResponse.json({ error: 'Choose an event, one sender and a role.' }, { status: 400 })
  if (!reason) return NextResponse.json({ error: 'Add a short reason for the change.' }, { status: 400 })
  const dup = supabaseAdmin.from('email_sender_links').select('id').eq('event_id', b.event_id).eq('role', b.role).eq('status', 'active')
  const { data: exists } = await (b.domain_id ? dup.eq('domain_id', b.domain_id) : dup.eq('mailbox_id', b.mailbox_id)).maybeSingle()
  if (exists) return NextResponse.json({ error: 'That sender already has this role for this event.' }, { status: 409 })
  const row = { event_id: b.event_id, domain_id: b.domain_id ?? null, mailbox_id: b.mailbox_id ?? null, role: b.role, reason, created_by: session.sid }
  const { data, error } = await supabaseAdmin.from('email_sender_links').insert(row).select('*').single()
  if (error) return NextResponse.json({ error: 'Could not save.' }, { status: 500 })
  await writeAudit(session, { action: 'link_added', entity: 'email_sender_links', entityId: data.id, after: row, reason })
  return NextResponse.json({ link: data })
}
