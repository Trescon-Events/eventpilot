import { NextRequest, NextResponse } from 'next/server'
import { gateDomainsApi } from '@/app/lib/email-senders/access'
import { supabaseAdmin } from '@/app/lib/supabase'
import { writeAudit } from '@/app/lib/email-senders/audit'

/* POST { domain_id, decision: 'stop' | 'keep' | 'clear', note } -> an admin decides a domain directly, skipping the monthly review.
   stop = we are letting it go (needs a reason); keep = always renew; clear = put it back into the normal review. Admin-only, audited. Changes nothing at the registrar. */
export async function POST(req: NextRequest) {
  const g = await gateDomainsApi(req, 'admin')
  if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => ({})) as Record<string, unknown>
  if (typeof b.domain_id !== 'string' || !['stop', 'keep', 'clear'].includes(String(b.decision))) return NextResponse.json({ error: 'Choose stop, keep or clear.' }, { status: 400 })
  const note = typeof b.note === 'string' ? b.note.trim().slice(0, 500) : ''
  if (b.decision === 'stop' && note.length < 3) return NextResponse.json({ error: 'Say why we are stopping this domain (a short reason).' }, { status: 400 })
  const { data: before } = await supabaseAdmin.from('email_domains').select('domain, admin_decision, admin_decision_note').eq('id', b.domain_id).maybeSingle()
  if (!before) return NextResponse.json({ error: 'Domain not found.' }, { status: 404 })
  const clear = b.decision === 'clear'
  const patch = clear ? { admin_decision: null, admin_decision_note: null, admin_decision_by: null, admin_decision_at: null } : { admin_decision: b.decision, admin_decision_note: note || null, admin_decision_by: g.session.sid, admin_decision_at: new Date().toISOString() }
  const { error } = await supabaseAdmin.from('email_domains').update(patch).eq('id', b.domain_id)
  if (error) return NextResponse.json({ error: 'Could not save.' }, { status: 500 })
  await writeAudit(g.session, { action: 'updated', entity: 'email_domains', entityId: b.domain_id, before: { admin_decision: before.admin_decision, note: before.admin_decision_note }, after: { admin_decision: clear ? null : b.decision, note }, reason: clear ? 'Put back into the monthly review' : `Admin decision: ${b.decision}${note ? ` (${note})` : ''}` })
  return NextResponse.json({ ok: true })
}
