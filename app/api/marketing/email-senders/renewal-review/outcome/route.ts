import { NextRequest, NextResponse } from 'next/server'
import { gateDomainsApi } from '@/app/lib/email-senders/access'
import { supabaseAdmin } from '@/app/lib/supabase'
import { writeAudit } from '@/app/lib/email-senders/audit'

/* POST { cycle_id, domain_id, outcome: renewed|lapse, note } -> an admin records what was actually done at the registrar, after the team's decision was sent. Admin-only. */
export async function POST(req: NextRequest) {
  const g = await gateDomainsApi(req, 'admin')
  if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => ({})) as Record<string, unknown>
  if (typeof b.cycle_id !== 'string' || typeof b.domain_id !== 'string' || !['renewed', 'lapse'].includes(String(b.outcome))) return NextResponse.json({ error: 'Choose renewed or lapse.' }, { status: 400 })
  const { data: c } = await supabaseAdmin.from('email_renewal_cycles').select('domain_ids, final_sent_at').eq('id', b.cycle_id).maybeSingle()
  if (!c || !c.final_sent_at) return NextResponse.json({ error: 'The team has not finished this review yet.' }, { status: 409 })
  if (!c.domain_ids.includes(b.domain_id)) return NextResponse.json({ error: 'That domain is not in this review.' }, { status: 400 })
  const note = typeof b.note === 'string' ? b.note.trim().slice(0, 500) : ''
  const { error } = await supabaseAdmin.from('email_renewal_outcomes').upsert({ cycle_id: b.cycle_id, domain_id: b.domain_id, outcome: b.outcome, note: note || null, done_by: g.session.sid, done_at: new Date().toISOString() })
  if (error) return NextResponse.json({ error: 'Could not save.' }, { status: 500 })
  await writeAudit(g.session, { action: 'renewal_outcome', entity: 'email_domains', entityId: b.domain_id, after: { outcome: b.outcome, note }, reason: 'Monthly renewal review' })
  return NextResponse.json({ ok: true })
}
