import { NextRequest, NextResponse } from 'next/server'
import { gateEitherApi } from '@/app/lib/email-senders/access'
import { supabaseAdmin } from '@/app/lib/supabase'
import { writeAudit } from '@/app/lib/email-senders/audit'

/* POST { id, reason } -> an admin closes a task that is no longer needed. A reason is required and logged. */
export async function POST(req: NextRequest) {
  const g = await gateEitherApi(req, 'admin'); if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => ({}))
  if (typeof b.id !== 'string' || typeof b.reason !== 'string' || b.reason.trim().length < 3) return NextResponse.json({ error: 'Give a reason.' }, { status: 400 })
  const { data: me } = await supabaseAdmin.from('staff_members').select('name').eq('id', g.session.sid).maybeSingle()
  const { error } = await supabaseAdmin.from('email_tasks').update({ status: 'dismissed', completed_at: new Date().toISOString(), completed_by: me?.name ?? 'An admin', note: b.reason.trim() }).eq('id', b.id).eq('status', 'open')
  if (error) return NextResponse.json({ error: 'Could not save.' }, { status: 500 })
  await writeAudit(g.session, { action: 'task_dismissed', entity: 'task', entityId: b.id, reason: b.reason.trim() })
  return NextResponse.json({ ok: true })
}
