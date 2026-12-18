import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { canDecide, type Change } from '@/app/lib/email-senders/changes'
import { writeAudit } from '@/app/lib/email-senders/audit'

/* POST { approve: boolean, note } -> approve or reject. Refused if you proposed it; two people acting at once -> exactly one wins. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const s = getSession(req)
  if (!s || !s.adm || s.vt) return NextResponse.json({ error: 'Admins only.' }, { status: 403 })
  const { id } = await params; const b = await req.json().catch(() => ({}))
  const { data: c } = await supabaseAdmin.from('email_change_requests').select('*').eq('id', id).maybeSingle()
  if (!c) return NextResponse.json({ error: 'Not found.' }, { status: 404 })
  const ok = canDecide(c as Change, s.sid); if (!ok.ok) return NextResponse.json({ error: ok.why }, { status: 403 })
  const note = String(b.note ?? '').trim()
  if (b.approve !== true && !note) return NextResponse.json({ error: 'Say why you are rejecting it.' }, { status: 400 })
  const status = b.approve === true ? 'approved' : 'rejected'
  const { data, error } = await supabaseAdmin.from('email_change_requests').update({ status, decided_by: s.sid, decided_at: new Date().toISOString(), decision_note: note || null }).eq('id', id).eq('status', 'pending').select('id')
  if (error) return NextResponse.json({ error: 'Could not save.' }, { status: 500 })
  if (!data?.length) return NextResponse.json({ error: 'Someone else just decided this one.' }, { status: 409 })
  await writeAudit(s, { action: `change_${status}`, entity: 'email_change_requests', entityId: id, reason: note || c.title })
  return NextResponse.json({ ok: true, status })
}
