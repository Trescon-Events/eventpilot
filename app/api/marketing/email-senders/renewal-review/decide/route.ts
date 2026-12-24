import { NextRequest, NextResponse } from 'next/server'
import { gateDomainsApi } from '@/app/lib/email-senders/access'
import { supabaseAdmin } from '@/app/lib/supabase'
import { writeAudit } from '@/app/lib/email-senders/audit'

/* POST { cycle_id, domain_id, decision: keep|discard, comment } -> a reviewer's answer for one domain (changeable until the round is finalised). A discard needs a comment. */
export async function POST(req: NextRequest) {
  const g = await gateDomainsApi(req, 'user')
  if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => ({})) as Record<string, unknown>
  if (typeof b.cycle_id !== 'string' || typeof b.domain_id !== 'string' || !['keep', 'discard'].includes(String(b.decision))) return NextResponse.json({ error: 'Choose keep or discard.' }, { status: 400 })
  const comment = typeof b.comment === 'string' ? b.comment.trim().slice(0, 500) : ''
  if (b.decision === 'discard' && comment.length < 3) return NextResponse.json({ error: 'Say why it is not needed (a short comment).' }, { status: 400 })
  const { data: c } = await supabaseAdmin.from('email_renewal_cycles').select('reviewer_ids, domain_ids, final_sent_at').eq('id', b.cycle_id).maybeSingle()
  if (!c) return NextResponse.json({ error: 'Review not found.' }, { status: 404 })
  if (c.final_sent_at) return NextResponse.json({ error: 'This review is closed.' }, { status: 409 })
  if (!c.reviewer_ids.includes(g.session.sid)) return NextResponse.json({ error: 'You are not a reviewer for this round.' }, { status: 403 })
  if (!c.domain_ids.includes(b.domain_id)) return NextResponse.json({ error: 'That domain is not in this review.' }, { status: 400 })
  const { error } = await supabaseAdmin.from('email_renewal_decisions').upsert({ cycle_id: b.cycle_id, domain_id: b.domain_id, staff_id: g.session.sid, decision: b.decision, comment: comment || null, decided_at: new Date().toISOString() })
  if (error) return NextResponse.json({ error: 'Could not save.' }, { status: 500 })
  await writeAudit(g.session, { action: 'renewal_decision', entity: 'email_domains', entityId: b.domain_id, after: { decision: b.decision, comment }, reason: 'Monthly renewal review' })
  return NextResponse.json({ ok: true })
}
