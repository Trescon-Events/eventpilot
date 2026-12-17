import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { writeAudit } from '@/app/lib/email-senders/audit'

/* POST { id, reason } -> end (retire) a sender link. History is kept; the row is marked ended, never deleted. */
export async function POST(req: NextRequest) {
  const session = getSession(req)
  if (!session || !session.adm || session.vt) return NextResponse.json({ error: 'Admins only.' }, { status: 403 })
  const b = await req.json().catch(() => ({}))
  const reason = typeof b.reason === 'string' ? b.reason.trim() : ''
  if (!b.id || !reason) return NextResponse.json({ error: 'A link and a reason are required.' }, { status: 400 })
  const { data: before } = await supabaseAdmin.from('email_sender_links').select('*').eq('id', b.id).eq('status', 'active').maybeSingle()
  if (!before) return NextResponse.json({ error: 'That link is not active.' }, { status: 404 })
  const { error } = await supabaseAdmin.from('email_sender_links').update({ status: 'ended', ended_at: new Date().toISOString() }).eq('id', b.id)
  if (error) return NextResponse.json({ error: 'Could not save.' }, { status: 500 })
  await writeAudit(session, { action: 'link_ended', entity: 'email_sender_links', entityId: b.id, before, after: { status: 'ended' }, reason })
  return NextResponse.json({ ok: true })
}
