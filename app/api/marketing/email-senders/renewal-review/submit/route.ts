import { NextRequest, NextResponse } from 'next/server'
import { gateDomainsApi } from '@/app/lib/email-senders/access'
import { supabaseAdmin } from '@/app/lib/supabase'
import { finalise } from '@/app/lib/email-senders/renewal-review'
import { readyToFinalise } from '@/app/lib/email-senders/renewal-rules'

/* POST { cycle_id } -> the reviewer confirms their answers (every domain must be answered). When the last reviewer submits, the admins get the final list straight away. */
export async function POST(req: NextRequest) {
  const g = await gateDomainsApi(req, 'user')
  if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => ({})) as Record<string, unknown>
  if (typeof b.cycle_id !== 'string') return NextResponse.json({ error: 'Missing review.' }, { status: 400 })
  const { data: c } = await supabaseAdmin.from('email_renewal_cycles').select('*').eq('id', b.cycle_id).maybeSingle()
  if (!c) return NextResponse.json({ error: 'Review not found.' }, { status: 404 })
  if (c.final_sent_at) return NextResponse.json({ error: 'This review is closed.' }, { status: 409 })
  if (!c.reviewer_ids.includes(g.session.sid)) return NextResponse.json({ error: 'You are not a reviewer for this round.' }, { status: 403 })
  const { data: mine } = await supabaseAdmin.from('email_renewal_decisions').select('domain_id').eq('cycle_id', c.id).eq('staff_id', g.session.sid)
  const missing = (c.domain_ids as string[]).filter(id => !(mine ?? []).some(m => m.domain_id === id)).length
  if (missing) return NextResponse.json({ error: `${missing} domain${missing > 1 ? 's are' : ' is'} still unanswered.` }, { status: 400 })
  await supabaseAdmin.from('email_renewal_submissions').upsert({ cycle_id: c.id, staff_id: g.session.sid, submitted_at: new Date().toISOString() })
  const { data: subs } = await supabaseAdmin.from('email_renewal_submissions').select('staff_id').eq('cycle_id', c.id)
  const r = readyToFinalise(c.reviewer_ids, (subs ?? []).map(s => s.staff_id), new Date(c.due_at), new Date())
  const sent = r.ready && !r.incomplete ? await finalise(c.id, false) : false
  return NextResponse.json({ ok: true, finalised: sent })
}
