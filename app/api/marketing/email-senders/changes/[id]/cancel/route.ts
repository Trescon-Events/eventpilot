import { NextRequest, NextResponse } from 'next/server'
import { gateApi } from '@/app/lib/email-senders/access'
import { supabaseAdmin } from '@/app/lib/supabase'
import { canCancel, type Change } from '@/app/lib/email-senders/changes'
import { writeAudit } from '@/app/lib/email-senders/audit'

/* POST -> the proposer withdraws a pending request. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await gateApi(req, 'user')
  if (g instanceof NextResponse) return g
  const s = g.session
  const { id } = await params
  const { data: c } = await supabaseAdmin.from('email_change_requests').select('*').eq('id', id).maybeSingle()
  if (!c) return NextResponse.json({ error: 'Not found.' }, { status: 404 })
  if (!canCancel(c as Change, s.sid)) return NextResponse.json({ error: 'Only the proposer can withdraw a pending request.' }, { status: 403 })
  const { error } = await supabaseAdmin.from('email_change_requests').update({ status: 'cancelled' }).eq('id', id).eq('status', 'pending')
  if (error) return NextResponse.json({ error: 'Could not save.' }, { status: 500 })
  await writeAudit(s, { action: 'change_cancelled', entity: 'email_change_requests', entityId: id, reason: c.title })
  return NextResponse.json({ ok: true })
}
