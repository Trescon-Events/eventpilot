import { NextRequest, NextResponse } from 'next/server'
import { gateApi } from '@/app/lib/email-senders/access'
import { supabaseAdmin } from '@/app/lib/supabase'
import { writeAudit } from '@/app/lib/email-senders/audit'

/* POST { domain_id, rating: high|medium|low|bad, reason } -> record a Google Postmaster domain-reputation reading by hand (Postmaster has no simple key-based API, so this is read from its dashboard). Admin-only, audit-logged. */
export async function POST(req: NextRequest) {
  const g = await gateApi(req, 'user')
  if (g instanceof NextResponse) return g
  const s = g.session
  const b = await req.json().catch(() => ({}))
  const rating = String(b.rating ?? '').toLowerCase()
  if (!['high', 'medium', 'low', 'bad'].includes(rating) || typeof b.domain_id !== 'string') return NextResponse.json({ error: 'Choose a domain and a rating.' }, { status: 400 })
  const { error } = await supabaseAdmin.from('email_reputation_readings').insert({ domain_id: b.domain_id, source: 'postmaster', metric: 'domain_reputation', value: rating })
  if (error) return NextResponse.json({ error: 'Could not save.' }, { status: 500 })
  await writeAudit(s, { action: 'reputation_recorded', entity: 'email_domains', entityId: b.domain_id, after: { source: 'postmaster', rating }, reason: String(b.reason ?? 'Read from Google Postmaster') })
  return NextResponse.json({ ok: true })
}
