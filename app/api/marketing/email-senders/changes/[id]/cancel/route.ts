import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { canCancel, type Change } from '@/app/lib/email-senders/changes'
import { writeAudit } from '@/app/lib/email-senders/audit'

/* POST -> the proposer withdraws a pending request. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const s = getSession(req)
  if (!s || !s.adm || s.vt) return NextResponse.json({ error: 'Admins only.' }, { status: 403 })
  const { id } = await params
  const { data: c } = await supabaseAdmin.from('email_change_requests').select('*').eq('id', id).maybeSingle()
  if (!c) return NextResponse.json({ error: 'Not found.' }, { status: 404 })
  if (!canCancel(c as Change, s.sid)) return NextResponse.json({ error: 'Only the proposer can withdraw a pending request.' }, { status: 403 })
  const { error } = await supabaseAdmin.from('email_change_requests').update({ status: 'cancelled' }).eq('id', id).eq('status', 'pending')
  if (error) return NextResponse.json({ error: 'Could not save.' }, { status: 500 })
  await writeAudit(s, { action: 'change_cancelled', entity: 'email_change_requests', entityId: id, reason: c.title })
  return NextResponse.json({ ok: true })
}
