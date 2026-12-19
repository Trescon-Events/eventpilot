import { NextRequest, NextResponse } from 'next/server'
import { gateApi } from '@/app/lib/email-senders/access'
import { supabaseAdmin } from '@/app/lib/supabase'
import { writeAudit } from '@/app/lib/email-senders/audit'
import { parseReading } from '@/app/lib/email-senders/readings-input'

/* POST { domain_id, kind?: 'postmaster' | 'mailivery_health' | 'placement', ... } -> record a reading typed in by hand from the Google Postmaster or Mailivery dashboard.
   (Postmaster has no simple key API; Mailivery's list API is not usable on our account.) Stored in email_reputation_readings; audited. */
export async function POST(req: NextRequest) {
  const g = await gateApi(req, 'user')
  if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => ({})) as Record<string, unknown>
  if (typeof b.domain_id !== 'string') return NextResponse.json({ error: 'Choose a domain.' }, { status: 400 })
  const r = parseReading(b)
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })
  const { data: dom } = await supabaseAdmin.from('email_domains').select('id').eq('id', b.domain_id).maybeSingle()
  if (!dom) return NextResponse.json({ error: 'Domain not found.' }, { status: 404 })
  const { error } = await supabaseAdmin.from('email_reputation_readings').insert({ domain_id: b.domain_id, ...r.row })
  if (error) return NextResponse.json({ error: 'Could not save.' }, { status: 500 })
  await writeAudit(g.session, { action: 'reputation_recorded', entity: 'email_domains', entityId: b.domain_id, after: { source: r.row.source, metric: r.row.metric, value: r.row.value }, reason: String(b.reason ?? r.label) })
  return NextResponse.json({ ok: true })
}
